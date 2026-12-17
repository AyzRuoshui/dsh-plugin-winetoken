// -*- coding: utf-8 -*-
// 2026-12-13 H3 卡死修复：插件轮询时长对齐 + 未终结文案给任务号/核对入口。全离线。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const videoProtocol = require('../src/video-protocol.js');

const ROOT = path.join(__dirname, '..');
const TASK_ID = 'video_direct_1312831544-minimax_video_h3-0716f248a4d247b6bd9f41d927efd63b';

test('插件轮询窗口提升到 900 秒（3s×300），覆盖 H3 实测 296s', () => {
  assert.ok(videoProtocol.DEFAULT_MAX_ATTEMPTS * videoProtocol.DEFAULT_POLL_INTERVAL_MS >= 900000,
    `轮询上限须至少 900s，实测 ${videoProtocol.DEFAULT_MAX_ATTEMPTS * videoProtocol.DEFAULT_POLL_INTERVAL_MS}ms`);
});

test('轮询超时按「已提交未终结」收口，带任务号与本地视频生成历史入口', () => {
  const msg = videoProtocol._timeoutMessage(TASK_ID);
  assert.match(msg, /未终结/);
  assert.match(msg, /任务号/);
  assert.ok(msg.includes(TASK_ID));
  assert.match(msg, /本地视频生成历史/);
  assert.match(msg, /退款/);
  assert.doesNotMatch(msg, /生成失败/);
});

test('超时兜底文案在任务号缺失时也不误导', () => {
  const msg = videoProtocol._timeoutMessage('');
  assert.match(msg, /900 秒/);
  assert.match(msg, /本地视频生成历史/);
  assert.doesNotMatch(msg, /生成失败/);
});

test('工具调用与协议层的超时文案均已替换旧误导句，轮询上限 900s', () => {
  for (const rel of ['src/video-protocol.js', 'src/tool.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!src.includes('视频生成已提交但轮询超时，稍后可在创作工坊历史中核对'),
      `${rel} 仍含旧误导文案`);
    assert.ok(!src.includes('最长300秒'), `${rel} 仍显示 300s 上限`);
  }
  const protoSrc = fs.readFileSync(path.join(ROOT, 'src', 'video-protocol.js'), 'utf8');
  assert.ok(protoSrc.includes('900 秒内服务端未终结'), 'video-protocol.js 未给服务端终结时长');
  assert.ok(protoSrc.includes('本地视频生成历史'), 'video-protocol.js 未给本地历史提示');
});

test('提交成功即落历史、超时不删：工具与历史层源码锚点均在位', () => {
  const tool = fs.readFileSync(path.join(ROOT, 'src/tool.js'), 'utf8');
  const hist = fs.readFileSync(path.join(ROOT, 'src/history.js'), 'utf8');
  // 聊天工具：提交回调落历史 + 超时只推进状态
  assert.ok(tool.includes('onSubmitted'), 'tool.js 缺提交成功回调');
  assert.ok(tool.includes('upsertHistoryItem'), 'tool.js 缺生成中历史落盘');
  assert.ok(tool.includes("status = /等待超时/.test(msg) ? 'timeout' : 'failed'"), 'tool.js 超时未保留记录');
  // Node 历史层：幂等 upsert / 按 taskId 回填 / 未完成筛选
  assert.ok(hist.includes('upsertHistoryItem'), 'history.js 缺 upsertHistoryItem');
  assert.ok(hist.includes('getIncompleteVideoHistory'), 'history.js 缺未完成续查筛选');
});
