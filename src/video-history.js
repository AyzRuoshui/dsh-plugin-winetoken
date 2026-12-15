// -*- coding: utf-8 -*-
/**
 * 视频生成任务历史记录纯函数（Node 侧 history.js / tool.js 使用）。
 * 零 fs / 零网络 / 零 DOM，可在 node --test 下直接验证。
 *
 * 约定（2026-12-13 修复 na 反馈「轮询超时后历史里找不到视频」）：
 *   1. 提交成功即落一条 type=video / status=generating / 带 taskId 的记录，url 允许为空；
 *   2. 轮询超时只把 status 标记 timeout，记录保留、绝不删除；
 *   3. 打开历史时对未完成记录续查服务端，回填 url 并把 status 改 succeeded。
 */
const INCOMPLETE_VIDEO_STATUSES = Object.freeze(['generating', 'submitting', 'polling', 'timeout']);

function normalizeTaskId(taskId) {
  return typeof taskId === 'string' ? taskId.trim() : '';
}

function isIncompleteVideoItem(item) {
  if (!item || item.type !== 'video') return false;
  if (!normalizeTaskId(item.taskId)) return false;
  if (item.url) return false;
  const status = typeof item.status === 'string' && item.status ? item.status : 'generating';
  return INCOMPLETE_VIDEO_STATUSES.includes(status);
}

/** 提交成功即生成的「生成中」历史占位记录（等待成片链接回填）。 */
function buildPendingVideoItem({
  taskId,
  model = 'MiniMax-H3',
  prompt = '',
  size = '',
  duration = null,
  source = 'llm_skill',
  id = '',
  createdAt = 0
} = {}) {
  const tid = normalizeTaskId(taskId);
  return {
    id: id || (tid ? `vid_${tid}` : `vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    createdAt: createdAt || Date.now(),
    taskId: tid,
    type: 'video',
    url: '',
    status: 'generating',
    model: model || 'MiniMax-H3',
    prompt: String(prompt || ''),
    size: size || '',
    duration: duration == null ? null : duration,
    source: source || 'llm_skill'
  };
}

/** 按 taskId（或 id）幂等插入/替换，保留已有 localPath 等字段。 */
function upsertVideoTask(list, item) {
  const arr = Array.isArray(list) ? list.slice() : [];
  if (!item || !item.taskId) return arr;
  const idx = arr.findIndex((x) => x && x.taskId && x.taskId === item.taskId);
  if (idx >= 0) {
    arr[idx] = { ...arr[idx], ...item, id: arr[idx].id || item.id };
    return arr;
  }
  const byId = arr.findIndex((x) => x && x.id && x.id === item.id);
  if (byId >= 0) {
    arr[byId] = { ...arr[byId], ...item };
    return arr;
  }
  arr.unshift(item);
  return arr;
}

/** 按 taskId 局部更新，未命中时原样返回（不新建，避免超时误插）。 */
function markVideoTask(list, taskId, patch) {
  const tid = normalizeTaskId(taskId);
  if (!tid || !patch || typeof patch !== 'object') return Array.isArray(list) ? list : [];
  return (Array.isArray(list) ? list : []).map((x) => (
    x && x.taskId && x.taskId === tid ? { ...x, ...patch } : x
  ));
}

/** 续查结果回填：有 url 则成片收口，无 url 则仅推进状态（失败/仍生成中）。 */
function mergeVideoRecheck(list, taskId, result) {
  const tid = normalizeTaskId(taskId);
  if (!tid) return Array.isArray(list) ? list : [];
  const res = result && typeof result === 'object' ? result : {};
  const patch = { ...res };
  delete patch.taskId;
  if (res.url) {
    patch.url = res.url;
    patch.status = res.status || 'succeeded';
    patch.error = res.error || '';
  } else if (res.status) {
    patch.status = res.status;
    patch.error = res.error || '';
  }
  return markVideoTask(list, tid, patch);
}

/** 按 taskId 查找视频任务记录（未命中返回 null）。 */
function findVideoByTaskId(list, taskId) {
  const tid = normalizeTaskId(taskId);
  if (!tid || !Array.isArray(list)) return null;
  return list.find((x) => x && normalizeTaskId(x.taskId) === tid) || null;
}

/**
 * 找最新一条未完成视频任务（列表按提交时间倒序：头插在最前，故首个未完成项即最新）。
 * 供续查工具在未带任务号时定位「刚超时、还没取到片」的那一条。
 */
function findLatestIncompleteVideo(list) {
  if (!Array.isArray(list)) return null;
  return list.find(isIncompleteVideoItem) || null;
}

module.exports = {
  INCOMPLETE_VIDEO_STATUSES,
  normalizeTaskId,
  isIncompleteVideoItem,
  buildPendingVideoItem,
  upsertVideoTask,
  markVideoTask,
  mergeVideoRecheck,
  findVideoByTaskId,
  findLatestIncompleteVideo
};
