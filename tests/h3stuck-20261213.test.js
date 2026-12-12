// -*- coding: utf-8 -*-
// 2026-12-13 H3 卡死修复：插件轮询时长对齐 + 未终结文案给任务号/核对入口。全离线。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const canvasVideo = require('../src/canvas-video.js');

const ROOT = path.join(__dirname, '..');
const TASK_ID = 'video_direct_1312831544-minimax_video_h3-0716f248a4d247b6bd9f41d927efd63b';

test('插件轮询窗口与服务端终结阈值同为 300 秒', () => {
  assert.equal(canvasVideo.DEFAULT_MAX_ATTEMPTS * canvasVideo.DEFAULT_POLL_INTERVAL_MS, 300000);
});

test('轮询超时按「已提交未终结」收口，带任务号与创作工坊历史入口', () => {
  const out = canvasVideo.reducePollResponse({ status: 'running' }, 100, 100, '', TASK_ID);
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
  const out = canvasVideo.reducePollResponse({ status: 'generating' }, 100, 100);
  assert.equal(out.status, canvasVideo.VIDEO_STATUS.TIMEOUT);
  assert.match(out.error, /300 秒/);
  assert.match(out.error, /创作工坊历史/);
  assert.doesNotMatch(out.error, /生成失败/);
});

test('未到轮询上限不得提前报超时', () => {
  const out = canvasVideo.reducePollResponse({ status: 'running' }, 99, 100, '', TASK_ID);
  assert.equal(out.status, canvasVideo.VIDEO_STATUS.POLLING);
  assert.equal(out.done, false);
});

test('工坊与工具调用的超时文案均已替换旧误导句', () => {
  for (const rel of ['src/client.js', 'src/tool.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!src.includes('视频生成已提交但轮询超时，稍后可在创作工坊历史中核对'),
      `${rel} 仍含旧误导文案`);
    assert.ok(src.includes('300 秒内服务端未终结'), `${rel} 未给服务端终结时长`);
    assert.ok(src.includes('创作工坊历史'), `${rel} 未给核对入口`);
  }
});
