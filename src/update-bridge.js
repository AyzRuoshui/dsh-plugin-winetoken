// -*- coding: utf-8 -*-
/**
 * v2.5.68 settings 更新命令桥（Node 侧，宿主沙箱适配）
 *
 * 背景：0.3.x 宿主渲染进程 sandbox:true + 禁 fs，旧文件桥（storages/winetoken_update_command.json）
 * 在渲染端写不进去。渲染端改走 settings.mutate 写 providers.winetoken.updateCommand
 * （与 apiKey/baseURL 同通道），本模块在宿主 Node 侧消费该命令：
 *   - 读取：优先宿主 configEditor 条目（entry.config.providers.winetoken），
 *     回退文本解析 cordis.patch.yml（零依赖正则，与 readExistingProviderAuthFromPatch 同风格）；
 *   - 消费：nonce 幂等（内存 + 磁盘双记录），校验 action/version 后调 updater.installUpdate；
 *   - 回写：安装结果写 storages/winetoken_update_status.json（复用 updater 状态文件，
 *     0.2.x 渲染端文件桥与命令 watcher 全部原样不动，零回归）。
 *
 * 安全边界与 updater.js 一致：只消费用户显式点击产生的命令；版本必须 VER_RE 合法；
 * 校验/备份/回滚由 updater.installUpdate 负责，本模块绝不绕过。
 */
const fs = require('fs');
const path = require('path');
const { homedir } = require('os');

const VER_RE = /^\d+\.\d+\.\d+$/;
const LAST_NONCE_FILE = 'winetoken_update_lastnonce.json';

function storagesDir(options = {}) {
  if (options && options.storageDir) return options.storageDir;
  if (options && options.home) return path.join(options.home, 'storages');
  return path.join(homedir(), '.dsh', 'storages');
}

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function writeJSON(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (_) { return false; }
}

/**
 * 从 patch 文本提取 providers.winetoken.updateCommand（零依赖行解析）。
 * 兼容两种 YAML 形态：
 *   1) 单行 JSON / 流式映射：updateCommand: {"action":"install",...}
 *   2) 多行缩进块映射：
 *      updateCommand:
 *        action: install
 *        version: "2.5.72"
 *        nonce: "1798030:abc"
 */
function parseYamlScalar(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1);
    return s.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner.replace(/''/g, "'");
  }
  if (s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

function readUpdateCommandFromPatchText(content, pId = 'winetoken') {
  const out = { found: false, command: null };
  if (!content) return out;
  const lines = content.split(/\r?\n/);
  const providerRe = new RegExp(`^([ \\t]+)` + pId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + `:\\s*$`);
  const cmdRe = /^([ \t]+)updateCommand:[ \t]*(.*)$/;
  let inProvider = false;
  let providerIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(providerRe);
    if (m) { inProvider = true; providerIndent = m[1].length; continue; }
    if (!inProvider) continue;
    const indent = (line.match(/^[ \t]*/) || [''])[0].length;
    if (line.trim() && indent <= providerIndent) { inProvider = false; continue; }
    const cm = line.match(cmdRe);
    if (!cm) continue;
    out.found = true;
    const cmdIndent = cm[1].length;
    const inlineVal = cm[2].trim();
    if (inlineVal) {
      if (inlineVal === 'null' || inlineVal === '~') {
        out.command = null;
      } else {
        try { out.command = JSON.parse(inlineVal); } catch (_) { out.command = null; }
      }
      break;
    }
    // 多行缩进块映射解析（在第一个冒号处分割，保留 nonce 中的冒号）
    const obj = {};
    let parsedAny = false;
    for (let j = i + 1; j < lines.length; j++) {
      const sub = lines[j];
      if (!sub.trim() || /^\s*#/.test(sub)) continue;
      const subIndent = (sub.match(/^[ \t]*/) || [''])[0].length;
      if (subIndent <= cmdIndent) break;
      const kv = sub.match(/^[ \t]+([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/);
      if (!kv) {
        parsedAny = false;
        break;
      }
      obj[kv[1]] = parseYamlScalar(kv[2]);
      parsedAny = true;
    }
    out.command = parsedAny ? obj : null;
    break;
  }
  return out;
}

/**
 * 双路读取：宿主 configEditor 条目优先（与 sync.readWinetokenProviderConfig 同模式），
 * 失败回退 cordis.patch.yml 文本。ctx 为宿主 apply 注入的 ctx（可空）。
 */
function readUpdateCommand(ctx, patchFile) {
  // 1. 宿主 configEditor
  try {
    const editor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor') : null;
    if (editor && typeof editor.entries === 'function') {
      const entry = editor.entries().find((e) => e && e.options && e.options.id === 'llm-pi-ai');
      const cfg = entry && (entry.config || entry.value || (entry.options && entry.options.config));
      const p = cfg && cfg.providers && cfg.providers.winetoken;
      if (p && p.updateCommand && typeof p.updateCommand === 'object') {
        return { found: true, command: p.updateCommand, source: 'configEditor' };
      }
    }
  } catch (_) {}
  // 2. patch 文本
  try {
    const file = patchFile || path.join(homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
    if (fs.existsSync(file)) {
      const r = readUpdateCommandFromPatchText(fs.readFileSync(file, 'utf8'));
      if (r.found && r.command) return { found: true, command: r.command, source: 'patch' };
      if (r.found) return { found: true, command: null, source: 'patch' };
    }
  } catch (_) {}
  return { found: false, command: null, source: null };
}

function loadLastNonce(options = {}) {
  const data = readJSON(path.join(storagesDir(options), LAST_NONCE_FILE), null);
  return (data && typeof data.nonce === 'string') ? data.nonce : '';
}

function saveLastNonce(nonce, options = {}) {
  writeJSON(path.join(storagesDir(options), LAST_NONCE_FILE), { nonce: String(nonce || ''), ts: Date.now() });
}

/**
 * 消费 settings 通道命令（由 index.js 的 profile watcher 与同步轮询调用）。
 * 幂等：nonce 与上次相同直接跳过；空命令/非法命令静默跳过。
 * 返回 { ok, reason?, consumed?, version? } —— consumed 表示本次真实执行了安装。
 */
async function consumeSettingsCommand(ctx, options = {}) {
  let r;
  try {
    r = readUpdateCommand(ctx, options.patchFile);
  } catch (e) {
    return { ok: false, reason: 'read-threw', message: e && e.message };
  }
  if (!r.found || !r.command) return { ok: false, reason: 'no-command' };
  const cmd = r.command;
  if (!cmd || cmd.action !== 'install') return { ok: false, reason: 'invalid-action' };
  const version = String(cmd.version || '');
  const nonce = String(cmd.nonce || '');
  if (!VER_RE.test(version) || !nonce) return { ok: false, reason: 'invalid-command' };

  // nonce 幂等：与本机上次已消费命令相同则跳过（settings 里的命令写入后长期驻留，不能重复安装）
  const last = loadLastNonce(options);
  if (last === nonce) return { ok: false, reason: 'already-consumed' };

  // 与状态文件 latestVersion 一致才安装（与 updater.consumeCommand 同判据）。
  // 若 Node 侧尚未生成状态文件（例如 0.3.x 渲染端 fetch 先行触发弹窗），当场补跑一次只读检查。
  const { getUpdateStatus, checkAndUpdate, installUpdate } = require('./updater.js');
  let status = getUpdateStatus(options) || {};
  if (!status.latestVersion && options.autoCheck !== false) {
    try {
      const checked = await checkAndUpdate(Object.assign({}, options, { quiet: true }));
      if (checked && checked.ok) status = checked;
      else status = getUpdateStatus(options) || status;
    } catch (_) {}
  }
  if (cmd.version !== status.latestVersion || status.hasUpdate !== true) {
    // 命令与当前检测状态不一致：记录 nonce 防止反复重试，同时回写终态回执避免渲染端干等 90 秒超时
    saveLastNonce(nonce, options);
    const staleResult = {
      nonce,
      version,
      ok: false,
      reason: 'stale-command',
      ts: Date.now()
    };
    try { clearUpdateCommand(ctx, staleResult); } catch (_) {}
    return { ok: false, reason: 'stale-command', latestVersion: status.latestVersion || null };
  }

  saveLastNonce(nonce, options);
  let result;
  try {
    result = await installUpdate(Object.assign({}, options, { version, nonce }));
  } catch (e) {
    result = { ok: false, reason: 'install-threw', message: e && e.message };
  }

  // v2.5.68+：消费后在同一次 editor.edit 中清理 updateCommand 并回写终态 updateResult
  // （供 0.3.x 渲染端只读 settings.describe() 拉取成败回执与 100%/失败进度条，零额外热重载）。
  const finalResult = {
    nonce,
    version,
    ok: !!(result && result.ok),
    reason: (result && result.reason) || (result && result.ok ? 'ok' : 'unknown'),
    ts: Date.now()
  };
  try { clearUpdateCommand(ctx, finalResult); } catch (_) {}

  return Object.assign({ consumed: true, version }, result);
}

/** 从宿主 configEditor 条目移除 providers.winetoken.updateCommand，并可选同一次写入终态 updateResult。 */
function clearUpdateCommand(ctx, finalResult = null) {
  const editor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor') : null;
  const entry = editor && typeof editor.entries === 'function'
    ? editor.entries().find((e) => e && e.options && e.options.id === 'llm-pi-ai') : null;
  if (!editor || typeof editor.edit !== 'function' || !entry || !entry.fiber) return Promise.resolve(false);
  return Promise.resolve(editor.edit(entry, (current) => {
    const providers = { ...(current.providers || {}) };
    const p = providers.winetoken;
    if (!p) return current;
    const hasCmd = Object.prototype.hasOwnProperty.call(p, 'updateCommand');
    if (!hasCmd && !finalResult) return current;
    const next = Object.assign({}, p);
    delete next.updateCommand;
    if (finalResult && typeof finalResult === 'object') {
      next.updateResult = finalResult;
    }
    providers.winetoken = next;
    return { ...current, providers };
  })).catch(() => false);
}

module.exports = {
  readUpdateCommandFromPatchText,
  readUpdateCommand,
  consumeSettingsCommand,
  clearUpdateCommand,
  loadLastNonce,
  saveLastNonce,
  VER_RE,
  LAST_NONCE_FILE
};
