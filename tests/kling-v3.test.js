// -*- coding: utf-8 -*-
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const parser = require('../src/parser.js');
const client = require('../src/client.js');
const video = require('../src/canvas-video.js');

test('Kling-V3 被识别为非对话视频模型，不进聊天下拉', () => {
  assert.equal(parser.isNonChatModel('Kling-V3'), true);
  assert.equal(parser.isNonChatModel('kling-video-v3'), true);
});

test('Kling-V3 走 /v1/videos 端点，载荷带 size 并按短边归一档位', () => {
  const ep = video.resolveVideoEndpoints('http://127.0.0.1:8765', 'Kling-V3');
  assert.equal(ep.submitUrl, 'http://127.0.0.1:8765/v1/videos');
  assert.equal(ep.pollUrl('vid_1'), 'http://127.0.0.1:8765/v1/videos/vid_1');
  assert.equal(ep.contentUrl('vid_1'), 'http://127.0.0.1:8765/v1/videos/vid_1/content');

  const low = video.buildVideoPayload({ model: 'Kling-V3', prompt: 'p', duration: 5, size: '1280x720' });
  assert.equal(low.size, '1280x720');
  assert.equal(low.resolution, '768P');
  const high = video.buildVideoPayload({ model: 'Kling-V3', prompt: 'p', duration: 5, size: '2560x1440' });
  assert.equal(high.size, '2560x1440');
  assert.equal(high.resolution, '2K');
});

test('resolveFallbackVideoResolution 对 Kling 保守落 768P，fallback 清单含双档', () => {
  assert.equal(client.resolveFallbackVideoResolution('Kling-V3'), '768P');
  assert.equal(client.resolveFallbackVideoResolution('kling-video-v3'), '768P');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'client.js'), 'utf8');
  assert.ok(src.includes("id: 'Kling-V3'"), 'client.js fallback 必须含 Kling-V3 条目');
  assert.ok(src.includes("name: 'Kling V3'"), '展示名必须是 Kling V3');
  assert.ok(src.includes("{ label: '2K 横屏'"), 'fallback 必须含 2K 档');
});
