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

function storagesDir() {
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
 * updateCommand 值由宿主 YAML 序列化（patch-engine 透传 JSON）或 configEditor 写入，
 * 形态为单行流式映射；本解析只认 key: 后跟 {…} 或多行 - k: v 缩进块。
 */
function readUpdateCommandFromPatchText(content, pId = 'winetoken') {
  const out = { found: false, command: null };
  if (!content) return out;
  const lines = content.split(/\r?\n/);
  const providerRe = new RegExp(`^([ \\t]+)` + pId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + `:\\s*$`);
  const cmdRe = /^[ \t]+updateCommand:\s*(.+?)\s*$/;
  let inProvider = false;
  let providerIndent = -1;
  for (const line of lines) {
    const m = line.match(providerRe);
    if (m) { inProvider = true; providerIndent = m[1].length; continue; }
    if (!inProvider) continue;
    const indent = (line.match(/^[ \t]*/) || [''])[0].length;
    if (line.trim() && indent <= providerIndent) { inProvider = false; continue; }
    const cm = line.match(cmdRe);
    if (cm) {
      out.found = true;
      try { out.command = JSON.parse(cm[1]); } catch (_) { out.command = null; }
      break;
    }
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

function loadLastNonce() {
  const data = readJSON(path.join(storagesDir(), LAST_NONCE_FILE), null);
  return (data && typeof data.nonce === 'string') ? data.nonce : '';
}

function saveLastNonce(nonce) {
  writeJSON(path.join(storagesDir(), LAST_NONCE_FILE), { nonce: String(nonce || ''), ts: Date.now() });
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
  const last = loadLastNonce();
  if (last === nonce) return { ok: false, reason: 'already-consumed' };

  // 与状态文件 latestVersion 一致才安装（与 updater.consumeCommand 同判据）
  const { getUpdateStatus, installUpdate } = require('./updater.js');
  const status = getUpdateStatus(options) || {};
  if (cmd.version !== status.latestVersion || status.hasUpdate !== true) {
    // 命令与当前检测状态不一致：记录 nonce 防止反复重试，但不安装
    saveLastNonce(nonce);
    return { ok: false, reason: 'stale-command', latestVersion: status.latestVersion || null };
  }

  saveLastNonce(nonce);
  let result;
  try {
    result = await installUpdate(Object.assign({}, options, { version, nonce }));
  } catch (e) {
    result = { ok: false, reason: 'install-threw', message: e && e.message };
  }

  // v2.5.68：消费后清理——无论成败都把 updateCommand 从宿主配置中移除，
  // 避免瞬态字段长期驻留（also 防 0.3.x strict schema 对未知 provider 字段敏感）。
  // 清理失败不影响安装结果（nonce 幂等已保证不重复安装）。
  try { clearUpdateCommand(ctx); } catch (_) {}

  return Object.assign({ consumed: true, version }, result);
}

/** 从宿主 configEditor 条目移除 providers.winetoken.updateCommand（尽力而为，同步内部已 try/catch）。 */
function clearUpdateCommand(ctx) {
  const editor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor') : null;
  const entry = editor && typeof editor.entries === 'function'
    ? editor.entries().find((e) => e && e.options && e.options.id === 'llm-pi-ai') : null;
  if (!editor || typeof editor.edit !== 'function' || !entry || !entry.fiber) return Promise.resolve(false);
  return Promise.resolve(editor.edit(entry, (current) => {
    const providers = { ...(current.providers || {}) };
    const p = providers.winetoken;
    if (!p || !Object.prototype.hasOwnProperty.call(p, 'updateCommand')) return current;
    const next = Object.assign({}, p);
    delete next.updateCommand;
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
