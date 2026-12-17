// -*- coding: utf-8 -*-
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const parser = require('../src/parser.js');
const video = require('../src/video-protocol.js');
const { requestVideoGeneration } = require('../src/tool.js');

test('Kling-V3 被识别为非对话视频模型，不进聊天下拉', () => {
  assert.equal(parser.isNonChatModel('Kling-V3'), true);
  assert.equal(parser.isNonChatModel('kling-video-v3'), true);
});

test('Kling-V3 走 /v1/videos 端点，工具载荷按 size 下发并提交', async () => {
  const ep = video.resolveVideoEndpoints('http://127.0.0.1:8765', 'Kling-V3');
  assert.equal(ep.submitUrl, 'http://127.0.0.1:8765/v1/videos');
  assert.equal(ep.pollUrl('vid_1'), 'http://127.0.0.1:8765/v1/videos/vid_1');
  assert.equal(ep.contentUrl('vid_1'), 'http://127.0.0.1:8765/v1/videos/vid_1/content');

  const calls = [];
  await requestVideoGeneration('http://127.0.0.1:8765/v1', 'key', {
    model: 'Kling-V3', prompt: 'p', duration: 5, size: '1280x720',
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ url: 'https://cdn.example/kling.mp4' }) };
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8765/v1/videos');
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.size, '1280x720');
  assert.equal(payload.duration, 5);
});

test('client.js fallback 清单含 Kling-V3 与 768P/2K 双档说明', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'client.js'), 'utf8');
  assert.ok(src.includes("id: 'Kling-V3'"), 'client.js fallback 必须含 Kling-V3 条目');
  assert.ok(src.includes("name: 'Kling V3'"), '展示名必须是 Kling V3');
  assert.ok(src.includes('768P；2K'), 'fallback 必须含 768P 与 2K 档说明');
});
