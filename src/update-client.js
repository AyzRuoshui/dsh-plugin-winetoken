// -*- coding: utf-8 -*-
/**
 * 更新弹窗纯逻辑（零依赖，Web/Node 同构，随 dist/client.js 一起打包）。
 * 只处理状态判定与文案，不碰 fs/network；宿主桥接由 client.js 负责。
 */
const VERSION_RE = /^\d+\.\d+\.\d+$/;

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
    default: return '安装未完成，原文件未改动';
  }
}

/** 用户点「立即更新」时写入命令文件；nonce 由本次会话生成，Node 消费后即删除。 */
function createInstallCommand(version, nonce, now = Date.now()) {
  return { action: 'install', version: String(version || ''), ts: now, nonce: String(nonce || '') };
}

module.exports = {
  compare, shouldPrompt, formatNotes, phaseLabel, failureLabel, createInstallCommand, VERSION_RE
};
