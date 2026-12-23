// -*- coding: utf-8 -*-
/**
 * WineToken 可信更新器（L3：检查 + 弹窗确认 + 用户点击后校验安装 + 失败回滚）
 *
 * 安全边界（硬约束，永久禁止 SEC-01 回归）：
 *  1. checkAndUpdate() 永远只读远程元数据，绝不下载/解压/写盘安装包；
 *  2. installUpdate() 只能由命令文件 watcher 在用户显式点击后调用，并校验 nonce；
 *  3. checksums 缺失/非法/不符 -> fail-closed，原文件零改动；
 *  4. 下载 URL 硬编码白名单 + 严格版本正则，不采信响应中的任意 URL；
 *  5. 只覆写代码白名单文件，用户配置/密钥/storages/profile patch 用户段永不触碰；
 *  6. 不 import()/eval 远程 JS，不拉可执行代码裸跑；覆写前备份，失败逆序回滚。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const crypto = require('crypto');

const { extractSafeTarGz } = require('../scripts/tar-util.cjs');

const REPO_OWNER = 'AyzRuoshui';
const REPO_NAME = 'dsh-plugin-winetoken';
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const GH_PROXY = 'https://gh-proxy.com/';
const RELEASE_PREFIX = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/`;
const TAG_RE = /^v\d+\.\d+\.\d+$/;
const VER_RE = /^\d+\.\d+\.\d+$/;
const TARBALL_PREFIX = 'dsh-plugin-winetoken-v';
const STATUS_FILE_NAME = 'winetoken_update_status.json';
const PREFS_FILE_NAME = 'winetoken_update_prefs.json';
const COMMAND_FILE_NAME = 'winetoken_update_command.json';
const FAILSTREAK_FILE_NAME = 'winetoken_update_failstreak.json';
const MAX_ASSET_BYTES = 30 * 1024 * 1024;

// ---------------------------------------------------------------------------
// 路径助手（全部可用 options.home / options.storageDir / options.pluginRoot 注入，便于测试）
// ---------------------------------------------------------------------------
function dshHome(options = {}) {
  return options.home || path.join(os.homedir(), '.dsh');
}
function storagesDir(options = {}) {
  return options.storageDir || path.join(dshHome(options), 'storages');
}
function statusPath(options = {}) { return path.join(storagesDir(options), STATUS_FILE_NAME); }
function prefsPath(options = {}) { return path.join(storagesDir(options), PREFS_FILE_NAME); }
function commandPath(options = {}) { return path.join(storagesDir(options), COMMAND_FILE_NAME); }
function failstreakPath(options = {}) { return path.join(storagesDir(options), FAILSTREAK_FILE_NAME); }
function tmpRoot(options = {}) { return path.join(dshHome(options), '.tmp'); }
function pluginRoot(options = {}) { return options.pluginRoot || PLUGIN_ROOT; }

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
function readJSON(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function writeJSON(file, data) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------------------
// 纯函数（单测直接覆盖）
// ---------------------------------------------------------------------------
function compareSemver(v1, v2) {
  const p1 = String(v1 || '').replace(/^v/, '').split('.').map(Number);
  const p2 = String(v2 || '').replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const a = Number.isFinite(p1[i]) ? p1[i] : 0;
    const b = Number.isFinite(p2[i]) ? p2[i] : 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

function plainText(body) {
  if (typeof body !== 'string') return '';
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_`>|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function validateRelease(release) {
  if (!release || typeof release !== 'object') return { ok: false, reason: 'no-release' };
  const tag = String(release.tag_name || '');
  if (!TAG_RE.test(tag)) return { ok: false, reason: 'invalid-tag' };
  const url = String(release.html_url || '');
  if (!url.startsWith(RELEASE_PREFIX)) return { ok: false, reason: 'invalid-url' };
  return {
    ok: true,
    tagName: tag,
    version: tag.slice(1),
    releaseNotes: plainText(release.body).slice(0, 200),
    releaseUrl: url
  };
}

function readPrefs(options = {}) {
  const p = readJSON(prefsPath(options));
  if (!p || typeof p !== 'object') return { ignoredVersion: null, snoozedUntil: 0 };
  return {
    ignoredVersion: typeof p.ignoredVersion === 'string' ? p.ignoredVersion : null,
    snoozedUntil: Number(p.snoozedUntil) || 0
  };
}
function writePrefs(prefs, options = {}) {
  writeJSON(prefsPath(options), {
    ignoredVersion: prefs && prefs.ignoredVersion ? String(prefs.ignoredVersion) : null,
    snoozedUntil: Number(prefs && prefs.snoozedUntil) || 0
  });
}

/** 纯状态机：是否应当弹窗（已忽略本版本 / 稍中休眠到点前不弹 / 无更新不弹）。 */
function shouldPrompt(status, prefs = {}, now = Date.now()) {
  if (!status || status.hasUpdate !== true) return false;
  const ver = String(status.latestVersion || '');
  if (!VER_RE.test(ver)) return false;
  const ignored = String(prefs.ignoredVersion || '');
  if (ignored && compareSemver(ver, ignored) <= 0) return false;
  if (Number(prefs.snoozedUntil) > now) return false;
  return true;
}

function buildDownloadUrls(version) {
  if (!VER_RE.test(String(version || ''))) throw new Error('[updater] 非法版本号');
  const name = TARBALL_PREFIX + version + '.tar.gz';
  // v2.5.66：下载源必须与 checksums 同源——release asset（release.cjs 产出并算 SHA 的那个包）。
  // 此前误指 GitHub 自动源码归档（archive/refs/tags），与 checksums.txt 字节永远对不上，校验必挂。
  const gh = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/v${version}/${name}`;
  const proxy = GH_PROXY + gh;
  return {
    tarballName: name,
    tarballUrls: [gh, proxy],
    checksumsUrls: [
      `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/v${version}/checksums.txt`,
      GH_PROXY + `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/v${version}/checksums.txt`
    ]
  };
}

/** 纯校验：checksums 必须恰好一行匹配本轮 tarball，且 SHA-256 一致。 */
function verifyArtifacts(tarball, checksums, version) {
  const { tarballName } = buildDownloadUrls(version);
  if (!Buffer.isBuffer(tarball) || tarball.length === 0) return { ok: false, reason: 'missing-tarball' };
  if (typeof checksums !== 'string' && !Buffer.isBuffer(checksums)) return { ok: false, reason: 'missing-checksums' };
  const text = (Buffer.isBuffer(checksums) ? checksums.toString('utf8') : checksums);
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const matched = lines.filter(line => {
    const m = /^([0-9a-fA-F]{64})\s+\*{0,2}(.+)$/.exec(line);
    if (!m) return false;
    return m[2].trim() === tarballName;
  });
  if (matched.length !== 1) return { ok: false, reason: 'checksum-missing' };
  const expected = matched[0].match(/^([0-9a-fA-F]{64})/)[1].toLowerCase();
  const actual = crypto.createHash('sha256').update(tarball).digest('hex');
  if (actual !== expected) return { ok: false, reason: 'checksum-mismatch' };
  return { ok: true, sha256: actual, tarballName };
}

// v2.5.56：Release tarball 加顶层目录（对齐 GitHub archive / ghproxy 布局）。
// 解包时统一剥离顶层目录前缀，isAllowedInstallPath 与安装落点均按剥离后路径判定。
const TOP_DIR_RE = /^dsh-plugin-winetoken-v\d+\.\d+\.\d+(?:-[a-z0-9]+)?\//;
function stripTopDir(name) {
  return String(name || '').replace(TOP_DIR_RE, '');
}

const EXACT_INSTALL_FILES = new Set(['cordis.patch.yml', 'icon.svg', 'README.md', 'package.json', 'dist/client.js']);
function isAllowedInstallPath(name) {
  if (typeof name !== 'string' || !name) return false;
  const stripped = stripTopDir(name);
  if (EXACT_INSTALL_FILES.has(stripped)) return true;
  if (/^src\/[^/]+\.m?js$/.test(stripped)) return true;
  if (/^src\/vendor\/.+/.test(stripped)) return true;
  if (/^locale\/[^/]+\.json$/.test(stripped)) return true;
  // v2.5.66：scripts/ 进安装白名单——updater 顶层 require ../scripts/tar-util.cjs，
  // 发布包若不带 scripts/，从 Release asset 安装的用户更新器加载即失败。仅放行 .cjs 代码文件。
  if (/^scripts\/[^/]+\.cjs$/.test(stripped)) return true;
  return false;
}
/** 纯解包白名单过滤（含 Zip-Slip 防御），供单测直接覆盖。 */
function extractAndFilter(tarball, options = {}) {
  const files = extractSafeTarGz(tarball, {
    allow: (name) => isAllowedInstallPath(name),
    maxFileBytes: Number(options.maxFileBytes) || MAX_ASSET_BYTES
  });
  // v2.5.56：剥离顶层目录，安装落点按包内相对路径写入插件根。
  return files.map(f => ({ name: stripTopDir(f.name), data: f.data }));
}

// ---------------------------------------------------------------------------
// 只读检查
// ---------------------------------------------------------------------------
function fetchJSON(url, hops = 0) {
  return new Promise((resolve) => {
    if (hops > 3) return resolve(null);
    https.get(url, {
      headers: {
        'User-Agent': 'WineToken-DSH-VersionChecker',
        'Accept': 'application/vnd.github+json'
      },
      timeout: 8000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const loc = String(res.headers.location);
        if (/^https:\/\/(api\.github\.com|github\.com|gh-proxy\.com)\//.test(loc)) {
          res.resume();
          return resolve(fetchJSON(loc, hops + 1));
        }
        res.resume();
        return resolve(null);
      }
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', chunk => { body += chunk; if (body.length > 2 * 1024 * 1024) res.destroy(); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (_) { resolve(null); } });
    }).on('error', () => resolve(null))
      .on('timeout', function () { this.destroy(); resolve(null); });
  });
}

// GET 文本（供版本检测跳转解析）。3xx 只白名单跟随 github.com / gh-proxy.com / codeload.github.com，
// 其余域名拒绝；非 200 或网络失败返回 null。与 fetchJSON 同口径，禁止跟随到任意第三方域。
function fetchText(url, hops = 0) {
  return new Promise((resolve) => {
    if (hops > 5) return resolve(null);
    https.get(url, {
      headers: {
        'User-Agent': 'WineToken-DSH-VersionChecker',
        'Accept': 'text/html,application/json'
      },
      timeout: 8000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const loc = String(res.headers.location);
        if (/^https:\/\/(github\.com|gh-proxy\.com|codeload\.github\.com)\//.test(loc)) {
          res.resume();
          return resolve(fetchText(loc, hops + 1));
        }
        res.resume();
        return resolve(null);
      }
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', chunk => { body += chunk; if (body.length > 512 * 1024) res.destroy(); });
      res.on('end', () => resolve(body));
    }).on('error', () => resolve(null))
      .on('timeout', function () { this.destroy(); resolve(null); });
  });
}

// v2.5.66：远程版本检测的三级回退。
// 1) api.github.com 直连；2) ghproxy 代理 api（当前 ghproxy 对 api.github.com 返回 403，已证无效，保留兼容）；
// 3) github.com/.../releases/latest 跳转解析 tag（ghproxy 可代理 github.com 域名，且支持跳转到 codeload/github 官方域）。
// 第 3 级只取版本号、不取正文，releaseNotes 留空，validateRelease 的 URL 校验仍按固定前缀构造。
const LATEST_RELEASE_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

async function fetchReleaseViaRedirect(fetchText) {
  const text = await fetchText(LATEST_RELEASE_URL);
  if (typeof text !== 'string') return null;
  const m = /\/releases\/tag\/(v\d+\.\d+\.\d+)/.exec(text);
  if (!m) return null;
  const tag = m[1];
  return {
    tag_name: tag,
    html_url: RELEASE_PREFIX + 'tag/' + tag,
    body: ''
  };
}

async function fetchRelease(options = {}) {
  const fetchJsonFn = (typeof options.fetchJSON === 'function') ? options.fetchJSON : fetchJSON;
  const fetchTextFn = (typeof options.fetchText === 'function') ? options.fetchText : fetchText;
  let release = await fetchJsonFn(API_URL);
  if (!release) release = await fetchJsonFn(GH_PROXY + API_URL);
  if (!release) release = await fetchReleaseViaRedirect(fetchTextFn);
  if (!release) release = await fetchReleaseViaRedirect(async (u) => fetchTextFn(GH_PROXY + u));
  return release;
}

let isChecking = false;
let failStreak = 0;

function checkIntervalMs() {
  return failStreak >= 3 ? 12 * 60 * 60 * 1000 : 4 * 60 * 60 * 1000;
}
function loadFailStreak(options = {}) {
  failStreak = Number(readJSON(failstreakPath(options), 0).count) || 0;
  return failStreak;
}
function bumpFailStreak(options = {}) {
  failStreak += 1;
  try { writeJSON(failstreakPath(options), { count: failStreak }); } catch (_) {}
}

async function checkAndUpdate(options = {}) {
  if (isChecking) return { ok: false, reason: 'busy' };
  isChecking = true;
  try {
    loadFailStreak(options);
    const pkg = readJSON(path.join(pluginRoot(options), 'package.json'));
    const currentVersion = (pkg && pkg.version) || '0.0.0';
    const release = await fetchRelease(options);
    if (!release) {
      bumpFailStreak(options);
      if (!options.quiet) console.warn('[WineToken Updater] 未能获取远程版本信息（静默降级）');
      return { ok: false, reason: 'fetch-failed', failStreak };
    }
    const v = validateRelease(release);
    if (!v.ok) {
      bumpFailStreak(options);
      return { ok: false, reason: v.reason, failStreak };
    }
    failStreak = 0;
    try { writeJSON(failstreakPath(options), { count: 0 }); } catch (_) {}

    const prefs = readPrefs(options);
    const newer = compareSemver(v.version, currentVersion) > 0;
    const ignored = !!(prefs.ignoredVersion && compareSemver(v.version, prefs.ignoredVersion) <= 0);
    // 保护进行中的安装状态或同版本的安装回执，避免 checkAndUpdate 把刚写入的进度/失败原因冲回 idle；
    // 对刚完成（ok === true && currentVersion === v.version）的回执保留 30 秒宽限窗口，防止前端未及轮询就丢提示。
    const prev = readJSON(statusPath(options)) || {};
    const keepInFlight = !!(prev.installPhase && prev.installPhase !== 'idle' && prev.installPhase !== 'done');
    const recentDone = !!(prev.installResult && prev.installResult.ok === true && currentVersion === v.version && (Date.now() - Number(prev.checkedAt || 0) < 30 * 1000));
    const keepSameVerResult = !!(prev.latestVersion === v.version && prev.installResult && (!(prev.installResult.ok === true && currentVersion === v.version) || recentDone));
    const preserveInstall = keepInFlight || keepSameVerResult;
    const statusData = {
      hasUpdate: newer && !ignored,
      currentVersion,
      latestVersion: v.version,
      tagName: v.tagName,
      releaseNotes: v.releaseNotes,
      releaseUrl: v.releaseUrl,
      checkedAt: Date.now(),
      installPhase: preserveInstall ? (prev.installPhase || 'idle') : 'idle',
      installProgress: preserveInstall ? (typeof prev.installProgress === 'number' ? prev.installProgress : null) : null,
      installResult: preserveInstall ? (prev.installResult || null) : null,
      ignored,
      failStreak: 0
    };
    writeJSON(statusPath(options), statusData);
    if (statusData.hasUpdate) {
      console.log(`[WineToken Updater] 检测到新版本 ${v.tagName}（当前 v${currentVersion}），等待用户在弹窗中确认。`);
    }
    return Object.assign({ ok: true }, statusData);
  } catch (err) {
    bumpFailStreak(options);
    if (!options.quiet) console.warn('[WineToken Updater] 检查版本异常:', err && err.message);
    return { ok: false, reason: 'exception', failStreak };
  } finally {
    isChecking = false;
  }
}

function getUpdateStatus(options = {}) {
  return readJSON(statusPath(options));
}

// ---------------------------------------------------------------------------
// 用户点击后的可信安装链路
// ---------------------------------------------------------------------------
// GitHub 下载必经 302 跳转（release asset → release-assets.githubusercontent.com，
// 自动归档 → codeload.github.com，ghproxy 镜像回源同理）。只允许跳到这些
// GitHub 官方 CDN 域名，其余一律拒绝并继续下一条 URL（fail-closed）。
const REDIRECT_ALLOW_RE = /^https:\/\/(release-assets\.githubusercontent\.com|codeload\.github\.com|objects\.githubusercontent\.com|github\.com|gh-proxy\.com)\//;

function downloadAsset(urls, dest, options = {}) {
  const timeoutMs = Number(options.downloadTimeoutMs) || 20000;
  const getOnce = (typeof options.fetchGet === 'function') ? options.fetchGet : https.get.bind(https);
  return new Promise((resolve) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= urls.length) return resolve({ ok: false, reason: 'download-failed' });
      const url = urls[idx++];
      tryDownload(url, 0);
    };
    const tryDownload = (url, hops) => {
      if (hops > 5) return tryNext();
      let req;
      try {
        req = getOnce(url, {
          headers: { 'User-Agent': 'WineToken-DSH-Updater', 'Accept': 'application/octet-stream' },
          timeout: timeoutMs
        }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const loc = String(res.headers.location);
            res.resume();
            if (REDIRECT_ALLOW_RE.test(loc)) return tryDownload(loc, hops + 1);
            return tryNext();
          }
          if (res.statusCode !== 200) { res.resume(); return tryNext(); }
          let bytes = 0;
          const totalBytes = Number(res.headers && res.headers['content-length']) || 0;
          const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
          let lastReportAt = 0;
          let lastReportPct = -1;
          const chunks = [];
          let aborted = false;
          res.on('data', chunk => {
            bytes += chunk.length;
            if (bytes > MAX_ASSET_BYTES) {
              aborted = true;
              res.destroy();
            } else {
              chunks.push(chunk);
              if (onProgress) {
                const now = Date.now();
                const pct = totalBytes > 0 ? Math.min(100, Math.round((bytes / totalBytes) * 100)) : null;
                if ((pct !== null && pct >= lastReportPct + 5) || (now - lastReportAt >= 200)) {
                  lastReportAt = now;
                  if (pct !== null) lastReportPct = pct;
                  try { onProgress({ receivedBytes: bytes, totalBytes, percent: pct }); } catch (_) {}
                }
              }
            }
          });
          res.on('end', () => {
            if (aborted) return resolve({ ok: false, reason: 'too-large' });
            if (onProgress) {
              try { onProgress({ receivedBytes: bytes, totalBytes: totalBytes || bytes, percent: 100 }); } catch (_) {}
            }
            try {
              fs.writeFileSync(dest, Buffer.concat(chunks));
              resolve({ ok: true, bytes });
            } catch (e) { resolve({ ok: false, reason: 'write-failed' }); }
          });
        });
      } catch (_) { return tryNext(); }
      req.on('error', () => tryNext())
        .on('timeout', function () { this.destroy(); tryNext(); });
    };
    tryNext();
  });
}

function writeInstallStatus(options, phase, installResult, progress = null) {
  try {
    const cur = readJSON(statusPath(options)) || {};
    const nextProgress = (typeof progress === 'number' && Number.isFinite(progress))
      ? Math.max(0, Math.min(100, Math.round(progress)))
      : (progress === null ? null : (typeof cur.installProgress === 'number' ? cur.installProgress : null));
    writeJSON(statusPath(options), Object.assign({}, cur, {
      installPhase: phase,
      installProgress: nextProgress,
      installResult: installResult || null,
      checkedAt: Date.now()
    }));
  } catch (_) {}
}

function rollback(backups) {
  for (let i = backups.length - 1; i >= 0; i--) {
    try {
      if (backups[i].backup && fs.existsSync(backups[i].backup)) {
        fs.copyFileSync(backups[i].backup, backups[i].target);
      } else {
        fs.unlinkSync(backups[i].target);
      }
    } catch (_) {}
  }
}

async function installUpdate(options = {}) {
  const version = String(options.version || '');
  if (!VER_RE.test(version)) return { ok: false, reason: 'invalid-version' };
  // nonce 必须由本次会话命令文件提供（命令 watcher 校验后才传进来）
  if (options.requireNonce !== false && !options.nonce) return { ok: false, reason: 'missing-nonce' };

  const { tarballName, tarballUrls, checksumsUrls } = buildDownloadUrls(version);
  const work = path.join(tmpRoot(options), 'winetoken-update-' + Date.now());
  const backupDir = path.join(tmpRoot(options), 'winetoken-update-backup');
  const root = pluginRoot(options);
  let tarball = null;
  let checksums = null;

  try {
    ensureDir(work);
    if (options.artifacts && Buffer.isBuffer(options.artifacts.tarball)) {
      tarball = options.artifacts.tarball;
      checksums = options.artifacts.checksums || '';
      writeInstallStatus(options, 'verifying', null, 82);
    } else {
      writeInstallStatus(options, 'downloading', null, 5);
      const tbPath = path.join(work, tarballName);
      const csPath = path.join(work, 'checksums.txt');
      const r1 = await downloadAsset(tarballUrls, tbPath, Object.assign({}, options, {
        onProgress: ({ percent }) => {
          const mapped = percent === null ? 30 : (5 + Math.round(percent * 0.65));
          writeInstallStatus(options, 'downloading', null, mapped);
        }
      }));
      if (!r1.ok) {
        writeInstallStatus(options, 'idle', { ok: false, reason: r1.reason }, null);
        return { ok: false, reason: r1.reason };
      }
      writeInstallStatus(options, 'downloading', null, 72);
      const r2 = await downloadAsset(checksumsUrls, csPath, Object.assign({}, options, {
        onProgress: ({ percent }) => {
          const mapped = percent === null ? 75 : (72 + Math.round(percent * 0.06));
          writeInstallStatus(options, 'downloading', null, mapped);
        }
      }));
      if (!r2.ok) {
        writeInstallStatus(options, 'idle', { ok: false, reason: r2.reason }, null);
        return { ok: false, reason: r2.reason };
      }
      tarball = fs.readFileSync(tbPath);
      checksums = fs.readFileSync(csPath, 'utf8');
      writeInstallStatus(options, 'verifying', null, 82);
    }

    const verified = verifyArtifacts(tarball, checksums, version);
    if (!verified.ok) {
      writeInstallStatus(options, 'idle', { ok: false, reason: verified.reason }, null);
      return verified;
    }

    let files;
    try {
      files = extractAndFilter(tarball, options);
    } catch (e) {
      const reason = 'unsafe-package';
      writeInstallStatus(options, 'idle', { ok: false, reason }, null);
      return { ok: false, reason, detail: e && e.message };
    }

    writeInstallStatus(options, 'installing', null, 92);
    ensureDir(backupDir);
    const stamp = Date.now();
    const backups = [];
    try {
      for (const file of files) {
        const target = path.join(root, file.name);
        ensureDir(path.dirname(target));
        let existing = null;
        if (fs.existsSync(target)) existing = fs.readFileSync(target);
        if (existing && Buffer.compare(existing, file.data) === 0) continue;
        const backup = path.join(backupDir, file.name + '.bak.' + stamp);
        if (existing) {
          ensureDir(path.dirname(backup));
          fs.copyFileSync(target, backup);
        }
        backups.push({ target, backup: existing ? backup : null });
        const tmp = target + '.new.' + stamp;
        fs.writeFileSync(tmp, file.data);
        fs.renameSync(tmp, target);
      }
    } catch (e) {
      rollback(backups);
      const result = { ok: false, reason: 'write-failed', detail: e && e.message };
      writeInstallStatus(options, 'idle', result, null);
      return result;
    }

    writeInstallStatus(options, 'done', { ok: true, needReload: true, version, sha256: verified.sha256 }, 100);
    return { ok: true, needReload: true, version, sha256: verified.sha256 };
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) {}
  }
}

/** 命令文件消费：watcher 调用，校验 action/nonce/version 后才安装，并立即消费掉命令文件。 */
async function consumeCommand(options = {}) {
  const cmd = readJSON(commandPath(options));
  if (!cmd || cmd.action !== 'install' || !cmd.nonce || !VER_RE.test(String(cmd.version || ''))) return null;
  try { fs.unlinkSync(commandPath(options)); } catch (_) {}
  const status = getUpdateStatus(options) || {};
  if (cmd.version !== status.latestVersion || status.hasUpdate !== true) return null;
  return installUpdate(Object.assign({}, options, { version: cmd.version, nonce: cmd.nonce }));
}

module.exports = {
  // 纯函数
  compareSemver, plainText, validateRelease, shouldPrompt, buildDownloadUrls,
  verifyArtifacts, isAllowedInstallPath, stripTopDir, extractAndFilter, checkIntervalMs,
  downloadAsset, fetchRelease, fetchReleaseViaRedirect,
  readPrefs, writePrefs, getUpdateStatus, consumeCommand,
  // 主链路
  checkAndUpdate, installUpdate,
  // 常量（测试/桥接复用）
  STATUS_FILE_NAME, PREFS_FILE_NAME, COMMAND_FILE_NAME, TARBALL_PREFIX,
  statusPath, prefsPath, commandPath, storagesDir, RELEASE_PREFIX, TAG_RE, VER_RE
};
