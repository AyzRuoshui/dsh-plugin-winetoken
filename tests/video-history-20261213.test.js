// -*- coding: utf-8 -*-
// 2026-12-13 na 反馈：轮询超时后历史里找不到视频。
// 验收：提交即落「生成中 + task_id」、超时不删、续查回填、超时后历史可找回。全离线、零网络、零生成。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ISOLATED_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-videohist-'));
process.env.HOME = ISOLATED_HOME;
process.env.USERPROFILE = ISOLATED_HOME;

const videoHistory = require('../src/video-history.js');
const history = require('../src/history.js');
const { requestVideoGeneration } = require('../src/tool.js');

const TID = 'video_direct_1312831544-minimax_video_h3-381';

test('VH1 提交成功即构造生成中记录：带 task_id、type=video、url 可空', () => {
  const item = videoHistory.buildPendingVideoItem({
    taskId: TID, model: 'MiniMax-H3', prompt: 'na 的测试', size: '1280x720', duration: 15
  });
  assert.equal(item.taskId, TID);
  assert.equal(item.type, 'video');
  assert.equal(item.status, 'generating');
  assert.equal(item.url, '');
  assert.equal(item.id, `vid_${TID}`);
  assert.equal(videoHistory.isIncompleteVideoItem(item), true);
  assert.equal(videoHistory.isIncompleteVideoItem({ ...item, url: 'https://cdn/x.mp4' }), false);
});

test('VH2 幂等 upsert：同 task_id 只一条，保留 localPath 等既有字段', () => {
  const first = videoHistory.buildPendingVideoItem({ taskId: TID, model: 'MiniMax-H3' });
  let list = videoHistory.upsertVideoTask([], first);
  list[0].localPath = 'asset:local_key';
  list = videoHistory.upsertVideoTask(list, videoHistory.buildPendingVideoItem({ taskId: TID, model: 'MiniMax-H3' }));
  assert.equal(list.length, 1);
  assert.equal(list[0].localPath, 'asset:local_key');
  assert.equal(list[0].status, 'generating');
});

test('VH3 超时只推进状态、不删记录；续查回填成片链接', () => {
  let list = videoHistory.upsertVideoTask([], videoHistory.buildPendingVideoItem({ taskId: TID }));
  list = videoHistory.markVideoTask(list, TID, { status: 'timeout', error: '900s 未终结' });
  assert.equal(list.length, 1, '超时不得删记录');
  assert.equal(list[0].status, 'timeout');
  assert.equal(videoHistory.isIncompleteVideoItem(list[0]), true, '超时记录仍须可续查');
  list = videoHistory.markVideoTask(list, TID, { status: 'polling', error: '' });
  list = videoHistory.mergeVideoRecheck(list, TID, { url: 'https://cdn/x.mp4', status: 'succeeded' });
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://cdn/x.mp4');
  assert.equal(list[0].status, 'succeeded');
  assert.equal(videoHistory.isIncompleteVideoItem(list[0]), false);
});

test('VH4 Node 历史层落盘往返：提交→超时→续查，超时后按 task_id 找得回', () => {
  assert.equal(history.HISTORY_FILE, path.join(ISOLATED_HOME, '.dsh', 'storages', 'winetoken_studio_history.json'));
  const pending = videoHistory.buildPendingVideoItem({ taskId: TID, model: 'MiniMax-H3', source: 'llm_skill' });
  history.upsertHistoryItem(pending);
  const raw = JSON.parse(fs.readFileSync(history.HISTORY_FILE, 'utf8'));
  assert.equal(raw.length, 1);
  assert.equal(raw[0].taskId, TID);
  assert.equal(raw[0].status, 'generating');
  assert.equal(history.getIncompleteVideoHistory().length, 1);

  // 超时：只改状态，磁盘记录仍在
  history.updateHistoryItemByTaskId(TID, { status: 'timeout', error: '900s 未终结' });
  const afterTimeout = JSON.parse(fs.readFileSync(history.HISTORY_FILE, 'utf8'));
  assert.equal(afterTimeout.length, 1, '超时后历史记录必须可找回');
  assert.equal(afterTimeout[0].status, 'timeout');
  assert.equal(history.getIncompleteVideoHistory().length, 1);

  // 打开历史续查回填
  history.mergeVideoHistoryRecheck(TID, { url: 'https://cdn/x.mp4', status: 'succeeded', error: '' });
  const backfilled = JSON.parse(fs.readFileSync(history.HISTORY_FILE, 'utf8'));
  assert.equal(backfilled.length, 1, '回填不得产生第二条');
  assert.equal(backfilled[0].url, 'https://cdn/x.mp4');
  assert.equal(backfilled[0].status, 'succeeded');
  assert.equal(history.getIncompleteVideoHistory().length, 0);
});

test('VH5 聊天工具提交成功即触发 onSubmitted 回调（历史入口可被拉起）', async () => {
  const submitted = [];
  const url = await requestVideoGeneration('https://relay.example/v1', 'key', {
    model: 'MiniMax-H3', prompt: 'x', duration: 5, size: '1280x720',
    fetchFn: async (u, init) => {
      if (u.endsWith('/videos')) return { ok: true, json: async () => ({ task_id: 'task_381_x' }) };
      return { ok: true, json: async () => ({ status: 'succeeded', url: 'https://cdn/done.mp4' }) };
    }
  }, { onSubmitted: (tid) => submitted.push(tid) });
  assert.equal(url, 'https://cdn/done.mp4');
  assert.deepEqual(submitted, ['task_381_x']);
});

test('VH6 版本 pin 2.5.71，发布正文保留 ghproxy 与续查工具说明', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, '2.5.71');
  const rel = fs.readFileSync(path.join(ROOT, 'scripts', 'release.cjs'), 'utf8');
  assert.ok(rel.includes('gh-proxy.com'), 'Release 正文缺 ghproxy 国内加速地址');
  assert.ok(rel.includes('winetoken_get_video_task'), 'Release 正文缺视频续查工具保留说明');
});
