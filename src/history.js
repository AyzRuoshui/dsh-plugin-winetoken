// -*- coding: utf-8 -*-
/**
 * WineToken 创作工坊持久化历史管理模块
 * 自动同步聊天中大模型自主调用的生成记录与工坊手动生成记录
 */
const fs = require('fs');
const path = require('path');
const { homedir } = require('os');
const videoHistory = require('./video-history.js');

const DSH_STORAGES_DIR = path.join(homedir(), '.dsh', 'storages');
const HISTORY_FILE = path.join(DSH_STORAGES_DIR, 'winetoken_studio_history.json');
const MAX_HISTORY_ITEMS = 200;

/**
 * 确保存储目录存在
 */
function ensureStorageDir() {
  try {
    if (!fs.existsSync(DSH_STORAGES_DIR)) {
      fs.mkdirSync(DSH_STORAGES_DIR, { recursive: true });
    }
  } catch (_) {}
}

/**
 * 读取历史列表
 */
function getHistoryList() {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
      const list = JSON.parse(raw);
      if (Array.isArray(list)) return list;
    }
  } catch (err) {
    console.warn('[WineToken History] 读取历史记录失败:', err.message);
  }
  return [];
}

/**
 * 保存一条新的生成记录
 * @param {Object} item - { id, type, model, prompt, url, size, duration, createdAt, source }
 */
function addHistoryItem(item) {
  if (!item || !item.url) return;
  ensureStorageDir();

  try {
    const list = getHistoryList();
    // 头部追加
    list.unshift({
      id: item.id || `winetoken_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      type: item.type || 'image', // 'image' | 'video'
      model: item.model || 'unknown',
      prompt: item.prompt || '',
      url: item.url,
      size: item.size || '1024x1024',
      duration: item.duration || null,
      createdAt: item.createdAt || new Date().toISOString(),
      source: item.source || 'llm_skill' // 'llm_skill' | 'studio_ui'
    });

    // 保留最近 MAX_HISTORY_ITEMS 条
    const trimmed = list.slice(0, MAX_HISTORY_ITEMS);
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
    return trimmed[0];
  } catch (err) {
    console.warn('[WineToken History] 写入历史记录失败:', err.message);
  }
}

/**
 * 落盘（统一收口，保留最近 MAX_HISTORY_ITEMS 条）。
 */
function persistHistoryList(list) {
  ensureStorageDir();
  const trimmed = (Array.isArray(list) ? list : []).slice(0, MAX_HISTORY_ITEMS);
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
  return trimmed;
}

/**
 * 提交成功即写入一条「生成中」视频记录（taskId 幂等，url 允许为空）。
 * 这样轮询超时/客户端退出后，历史里仍可按任务号找回，并由客户端续查回填成片。
 */
function upsertHistoryItem(item) {
  if (!item || item.type !== 'video' || !videoHistory.normalizeTaskId(item.taskId)) return null;
  const next = videoHistory.upsertVideoTask(getHistoryList(), item);
  const trimmed = persistHistoryList(next);
  return trimmed.find((x) => x && x.taskId === item.taskId) || null;
}

/** 按 taskId 局部更新历史记录（回填成片 / 标记 timeout / failed，均不删记录）。 */
function updateHistoryItemByTaskId(taskId, patch) {
  const tid = videoHistory.normalizeTaskId(taskId);
  if (!tid) return null;
  const next = videoHistory.markVideoTask(getHistoryList(), tid, patch);
  const trimmed = persistHistoryList(next);
  return trimmed.find((x) => x && x.taskId === tid) || null;
}

/** 打开历史时筛出需要续查服务端的未完成视频任务。 */
function getIncompleteVideoHistory() {
  return getHistoryList().filter(videoHistory.isIncompleteVideoItem);
}

/** 把一次续查结果合并进历史并落盘。 */
function mergeVideoHistoryRecheck(taskId, result) {
  const tid = videoHistory.normalizeTaskId(taskId);
  if (!tid) return null;
  const next = videoHistory.mergeVideoRecheck(getHistoryList(), tid, result);
  const trimmed = persistHistoryList(next);
  return trimmed.find((x) => x && x.taskId === tid) || null;
}

/** 按 taskId 读回历史记录（续查工具据此取 model 等提交上下文，未命中返回 null）。 */
function findVideoHistoryByTaskId(taskId) {
  const tid = videoHistory.normalizeTaskId(taskId);
  if (!tid) return null;
  return videoHistory.findVideoByTaskId(getHistoryList(), tid);
}

/** 最新一条未完成视频任务（生成超时后无任务号续查时的定位入口，未命中返回 null）。 */
function getLatestIncompleteVideoHistory() {
  return videoHistory.findLatestIncompleteVideo(getHistoryList());
}

module.exports = {
  HISTORY_FILE,
  getHistoryList,
  addHistoryItem,
  upsertHistoryItem,
  updateHistoryItemByTaskId,
  getIncompleteVideoHistory,
  getLatestIncompleteVideoHistory,
  findVideoHistoryByTaskId,
  mergeVideoHistoryRecheck
};
