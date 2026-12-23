// -*- coding: utf-8 -*-
/**
 * 更新弹窗纯逻辑（零依赖，Web/Node 同构，随 dist/client.js 一起打包）。
 * 只处理状态判定与文案，不碰 fs/network；宿主桥接由 client.js 负责。
 * v2.5.68：新增 release 校验/归一化纯函数，供渲染端 GitHub fetch 检测通道
 * （0.3.x 宿主沙箱禁 fs，文件桥不可用时由 fetch 通道接管检测）。
 */
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const TAG_RE = /^v\d+\.\d+\.\d+$/;

function compare(v1, v2) {
  const a = String(v1 || '').replace(/^v/, '').split('.').map(Number);
  const b = String(v2 || '').replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const x = Number.isFinite(a[i]) ? a[i] : 0;
    const y = Number.isFinite(b[i]) ? b[i] : 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/** 是否弹窗：无更新 / 已忽略本版本 / 稍后休眠未到期 均不弹。 */
function shouldPrompt(status, prefs = {}, now = Date.now()) {
  if (!status || status.hasUpdate !== true) return false;
  const ver = String(status.latestVersion || '');
  if (!VERSION_RE.test(ver)) return false;
  const ignored = String(prefs.ignoredVersion || '');
  if (ignored && compare(ver, ignored) <= 0) return false;
  if (Number(prefs.snoozedUntil) > now) return false;
  return true;
}

/**
 * v2.5.68：GitHub API release 对象 → 本地状态对象（纯函数，与 updater.validateRelease 同口径）。
 * tag 必须 v\d+\.\d+\.\d+，html_url 必须以 releases/ 前缀开头；不合法返回 null（调用方静默跳过）。
 */
function validateRemoteRelease(release, repoOwner, repoName, currentVersion = '') {
  if (!release || typeof release !== 'object') return null;
  const tag = String(release.tag_name || '');
  if (!TAG_RE.test(tag)) return null;
  const prefix = 'https://github.com/' + String(repoOwner || '') + '/' + String(repoName || '') + '/releases/';
  const url = String(release.html_url || '');
  if (!url.startsWith(prefix)) return null;
  const body = typeof release.body === 'string' ? release.body : '';
  const flat = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_`>|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    hasUpdate: true,
    currentVersion: String(currentVersion || '').replace(/^v/, ''),
    latestVersion: tag.slice(1),
    tagName: tag,
    releaseNotes: flat.slice(0, 200),
    releaseUrl: url,
    channel: 'web-fetch'
  };
}

/** v2.5.68：prefs 的 localStorage 兼容层（0.3.x 读不到 prefs 文件时的同形状替换）。 */
function sanitizePrefs(prefs) {
  const p = (prefs && typeof prefs === 'object') ? prefs : {};
  return {
    ignoredVersion: typeof p.ignoredVersion === 'string' ? p.ignoredVersion : null,
    snoozedUntil: Number(p.snoozedUntil) || 0
  };
}

function formatNotes(text, max = 200) {
  if (typeof text !== 'string') return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max) + '…' : flat;
}

function phaseLabel(phase, version) {
  const v = String(version || '');
  switch (phase) {
    case 'downloading': return '下载中…';
    case 'verifying': return '校验中…';
    case 'installing': return '安装中…';
    case 'done': return `已更新到 v${v}，请点击宿主「重载窗口」或重启客户端生效`;
    default: return '';
  }
}

function failureLabel(reason) {
  switch (reason) {
    case 'checksum-mismatch': return '校验失败，已取消安装，原文件未改动';
    case 'checksum-missing': return '校验文件缺失或格式非法，已取消安装，原文件未改动';
    case 'unsafe-package': return '安装包路径校验未通过，已取消安装，原文件未改动';
    case 'write-failed': return '安装失败，已回滚到原文件，请稍后重试';
    case 'download-failed':
    case 'too-large': return '下载失败，未作任何改动，请稍后重试';
    case 'invalid-version': return '版本信息非法，已取消安装';
    case 'stale-command': return '本地检测状态尚未就绪或版本已变更，请重试';
    default: return '安装未完成，原文件未改动';
  }
}

/** 用户点「立即更新」时写入命令文件；nonce 由本次会话生成，Node 消费后即删除。 */
function createInstallCommand(version, nonce, now = Date.now()) {
  return { action: 'install', version: String(version || ''), ts: now, nonce: String(nonce || '') };
}

/**
 * v2.5.68：渲染端写入宿主 settings 的更新命令 op（纯函数，失败回退由调用方处理）。
 * 命令体与文件桥 createInstallCommand 同形，Node 侧消费逻辑可复用 nonce/版本校验。
 */
function createSettingsCommandOps(version, nonce, now = Date.now()) {
  return [{
    op: 'set',
    path: ['providers', 'winetoken', 'updateCommand'],
    value: { action: 'install', version: String(version || ''), ts: now, nonce: String(nonce || '') }
  }];
}

module.exports = {
  compare, shouldPrompt, formatNotes, phaseLabel, failureLabel, createInstallCommand, VERSION_RE,
  validateRemoteRelease, sanitizePrefs, createSettingsCommandOps, TAG_RE
};
