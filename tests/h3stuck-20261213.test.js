// -*- coding: utf-8 -*-
// 2026-12-13 H3 卡死修复：插件轮询时长对齐 + 未终结文案给任务号/核对入口。全离线。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const canvasVideo = require('../src/canvas-video.js');

const ROOT = path.join(__dirname, '..');
const TASK_ID = 'video_direct_1312831544-minimax_video_h3-0716f248a4d247b6bd9f41d927efd63b';

test('插件轮询窗口提升到 900 秒（3s×300），覆盖 H3 实测 296s', () => {
  assert.ok(canvasVideo.DEFAULT_MAX_ATTEMPTS * canvasVideo.DEFAULT_POLL_INTERVAL_MS >= 900000,
    `轮询上限须至少 900s，实测 ${canvasVideo.DEFAULT_MAX_ATTEMPTS * canvasVideo.DEFAULT_POLL_INTERVAL_MS}ms`);
});

test('轮询超时按「已提交未终结」收口，带任务号与创作工坊历史入口', () => {
  const out = canvasVideo.reducePollResponse({ status: 'running' }, 300, 300, '', TASK_ID);
  assert.equal(out.status, canvasVideo.VIDEO_STATUS.TIMEOUT);
  assert.equal(out.done, true);
  assert.equal(out.videoUrl, '');
  assert.match(out.error, /未终结/);
  assert.match(out.error, /任务号/);
  assert.ok(out.error.includes(TASK_ID));
  assert.match(out.error, /创作工坊历史/);
  assert.match(out.error, /退款/);
  assert.doesNotMatch(out.error, /生成失败/);
});

test('超时兜底文案在任务号缺失时也不误导', () => {
  const out = canvasVideo.reducePollResponse({ status: 'generating' }, 300, 300);
  assert.equal(out.status, canvasVideo.VIDEO_STATUS.TIMEOUT);
  assert.match(out.error, /900 秒/);
  assert.match(out.error, /创作工坊历史/);
  assert.doesNotMatch(out.error, /生成失败/);
});

test('未到轮询上限不得提前报超时', () => {
  const out = canvasVideo.reducePollResponse({ status: 'running' }, 299, 300, '', TASK_ID);
  assert.equal(out.status, canvasVideo.VIDEO_STATUS.POLLING);
  assert.equal(out.done, false);
});

test('工坊与工具调用的超时文案均已替换旧误导句，轮询上限 900s', () => {
  for (const rel of ['src/client.js', 'src/tool.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!src.includes('视频生成已提交但轮询超时，稍后可在创作工坊历史中核对'),
      `${rel} 仍含旧误导文案`);
    assert.ok(src.includes('900 秒内服务端未终结'), `${rel} 未给服务端终结时长`);
    assert.ok(src.includes('创作工坊历史'), `${rel} 未给核对入口`);
    assert.ok(!src.includes('最长300秒'), `${rel} 仍显示 300s 上限`);
  }
});

test('提交成功即落历史、超时不删、打开历史续查回填：三处源码锚点均在位', () => {
  const client = fs.readFileSync(path.join(ROOT, 'src/client.js'), 'utf8');
  const tool = fs.readFileSync(path.join(ROOT, 'src/tool.js'), 'utf8');
  const hist = fs.readFileSync(path.join(ROOT, 'src/history.js'), 'utf8');
  // 工坊 UI：提交即记生成中 + 挂载续查 + 手动核对
  assert.ok(client.includes('recordPendingVideoTask'), 'client.js 缺提交即落历史入口');
  assert.ok(client.includes('recheckIncompleteVideoHistory'), 'client.js 缺打开历史续查入口');
  assert.ok(client.includes("React.useEffect(() => { recheckIncompleteVideoHistory(); }"), 'client.js 缺挂载即续查');
  assert.ok(client.includes('status: \'timeout\''), 'client.js 超时未标记状态（记录保留）');
  // 聊天工具：提交回调落历史 + 超时只推进状态
  assert.ok(tool.includes('onSubmitted'), 'tool.js 缺提交成功回调');
  assert.ok(tool.includes('upsertHistoryItem'), 'tool.js 缺生成中历史落盘');
  assert.ok(tool.includes("status = /等待超时/.test(msg) ? 'timeout' : 'failed'"), 'tool.js 超时未保留记录');
  // Node 历史层：幂等 upsert / 按 taskId 回填 / 未完成筛选
  assert.ok(hist.includes('upsertHistoryItem'), 'history.js 缺 upsertHistoryItem');
  assert.ok(hist.includes('getIncompleteVideoHistory'), 'history.js 缺未完成续查筛选');
});
