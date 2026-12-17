// -*- coding: utf-8 -*-
/**
 * WineToken 共享视频生成协议纯函数 (VideoProtocol)
 * 供宿主 Agent 工具 (tool.js) 处理 /v1/videos 与 /v1/videos/generations
 * 的端点路由、轮询状态归一、结果提取与错误解析（零 fs/DOM/画布依赖）。
 */

const DEFAULT_MAX_ATTEMPTS = 300;
const DEFAULT_POLL_INTERVAL_MS = 3000;
const VIDEO_POLL_TIMEOUT_MS = DEFAULT_MAX_ATTEMPTS * DEFAULT_POLL_INTERVAL_MS;
const MAX_ERROR_TEXT_LEN = 200;

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function firstString(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return '';
}

function normalizeV1Base(url) {
  const clean = (url || '').trim().replace(/\/+$/, '');
  return clean.endsWith('/v1') ? clean : `${clean}/v1`;
}

function resolveVideoEndpoints(baseUrl, model = '') {
  const v1 = normalizeV1Base(baseUrl);
  const isMiniMax = /minimax|hailuo|kling/i.test(model) || /^omni-1\.2-flash$/i.test(model);
  if (isMiniMax) {
    return {
      submitUrl: `${v1}/videos`,
      pollUrl: (taskId) => `${v1}/videos/${taskId}`,
      contentUrl: (taskId) => `${v1}/videos/${taskId}/content`,
      protocol: 'minimax-videos'
    };
  }
  return {
    submitUrl: `${v1}/videos/generations`,
    pollUrl: (taskId) => `${v1}/videos/generations/${taskId}`,
    contentUrl: (taskId) => `${v1}/videos/generations/${taskId}`,
    protocol: 'standard-generations'
  };
}

function nestedUrl(node) {
  if (Array.isArray(node)) {
    const first = node[0];
    return isObject(first) ? firstString(first.url, first.video_url, first.result_url, first.download_url) : '';
  }
  if (!isObject(node)) return '';
  const first = Array.isArray(node.data) ? node.data[0] : null;
  return firstString(
    node.url, node.video_url, node.result_url, node.download_url,
    nestedUrl(node.content),
    nestedUrl(node.data),
    nestedUrl(node.output),
    isObject(first) ? (first.url || first.video_url || first.result_url || first.download_url) : ''
  );
}

/** 轮询状态归一：succeeded | failed | cancelled | running | '' */
function normalizePollStatus(raw) {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!s) return '';
  if (s === 'succeeded' || s === 'success' || s === 'completed' || s === 'done' || s === 'finished') return 'succeeded';
  if (s === 'failed' || s === 'failure' || s === 'error') return 'failed';
  if (s === 'cancelled' || s === 'canceled' || s === 'cancel') return 'cancelled';
  if (s === 'running' || s === 'in_progress' || s === 'inprogress' || s === 'processing'
    || s === 'queued' || s === 'queueing' || s === 'submitted' || s === 'not_start' || s === 'pending') return 'running';
  return s;
}

/** 从轮询响应中提取归一状态 */
function extractPollStatus(payload) {
  if (!isObject(payload)) return '';
  const direct = normalizePollStatus(
    firstString(payload.status, payload.state, payload.task_status)
  );
  if (direct) return direct;
  const nested = isObject(payload.data) ? payload.data : null;
  if (nested) {
    return normalizePollStatus(firstString(nested.status, nested.state, nested.task_status));
  }
  return '';
}

/** 从轮询响应中提取成片直链 */
function extractPollUrl(payload) {
  if (!isObject(payload)) return '';
  return firstString(nestedUrl(payload), nestedUrl(payload.output), nestedUrl(payload.data));
}

function truncateErrorText(text, maxLen = MAX_ERROR_TEXT_LEN) {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

/** 按优先级提取接口失败错误文案 */
function extractApiErrorMessage({ parsed = null, rawText = '', status = null, fallback = '' } = {}) {
  let obj = parsed;
  if (!obj && typeof rawText === 'string' && rawText.trim()) {
    try {
      const candidate = JSON.parse(rawText);
      if (isObject(candidate)) obj = candidate;
    } catch (_) {}
  }
  if (isObject(obj)) {
    const structuredMsg = firstString(
      isObject(obj.error) ? obj.error.message : '',
      obj.message,
      obj.error_msg,
      obj.msg
    );
    if (structuredMsg) return structuredMsg;
  }
  const truncated = truncateErrorText(rawText);
  if (truncated) return truncated;
  if (status) return `HTTP ${status}`;
  return firstString(fallback);
}

/** 从 Fetch Response 读取文本并按统一优先级提取错误文案 */
async function readResponseErrorMessage(res, fallback = '') {
  let rawText = '';
  let textReadOk = false;
  let parsed = null;
  if (res && typeof res.text === 'function') {
    try {
      rawText = await res.text();
      textReadOk = true;
    } catch (_) {}
  }
  if (!textReadOk && res && typeof res.json === 'function') {
    try {
      const candidate = await res.json();
      if (isObject(candidate)) parsed = candidate;
    } catch (_) {}
  }
  return extractApiErrorMessage({
    parsed,
    rawText,
    status: res ? res.status : null,
    fallback
  });
}

function _timeoutMessage(taskId) {
  const id = typeof taskId === 'string' ? taskId.trim() : '';
  return id
    ? `视频生成已提交（任务号 ${id}），但等待超时（900 秒内服务端未终结）；任务已记入本地视频生成历史（生成中），后续可用 winetoken_get_video_task 按任务号 ${id} 续查取片（只读查询、不扣费），请勿重复提交；若服务端最终判失败将原路退款`
    : '视频生成已提交但等待超时（900 秒内服务端未终结，任务号未返回）；任务已记入本地视频生成历史，可用 winetoken_get_video_task 续查最新未完成任务（只读查询、不扣费），请勿重复提交；若服务端最终判失败将原路退款';
}

module.exports = {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_POLL_INTERVAL_MS,
  VIDEO_POLL_TIMEOUT_MS,
  normalizeV1Base,
  resolveVideoEndpoints,
  normalizePollStatus,
  extractPollStatus,
  extractPollUrl,
  extractApiErrorMessage,
  readResponseErrorMessage,
  _timeoutMessage
};
