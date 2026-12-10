// -*- coding: utf-8 -*-
// H3 尾帧客户端恢复回归测试（2026-12-10，全程 mock、零真实生成）
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildVideoPayload, getVideoModelCapabilities } = require('../src/canvas-video.js');
const { requestVideoGeneration } = require('../src/tool.js');

const FIRST = 'data:image/png;base64,cG5n';
const LAST = 'data:image/png;base64,cG5n2';
const REF = 'data:image/png;base64,cG5nMw==';

function okJson(data) {
  return { ok: true, json: async () => data };
}

test('H3 尾帧 - 首帧+尾帧下发到 metadata.last_frame_image（与首帧同形）', () => {
  const p = buildVideoPayload({
    model: 'MiniMax-H3', prompt: '从 A 过渡到 B', duration: 5, size: '1280x720',
    firstFrameUrl: FIRST, lastFrameUrl: LAST, referenceMode: 'first_frame'
  });
  assert.equal(p.image, FIRST);
  assert.equal(p.metadata.first_frame_image, FIRST);
  assert.equal(p.metadata.last_frame_image, LAST);
  assert.equal(p.metadata.ratio, '16:9');
  // 帧模式不下发显式 aspect_ratio（网关 aspect_ratio + 帧必 400），ratio 走 size 形式
  assert.equal('aspect_ratio' in p, false);
});

test('H3 尾帧 - 尾帧须配首帧：只有尾帧时绝不下发尾帧字段', () => {
  const p = buildVideoPayload({
    model: 'MiniMax-H3', prompt: 'x', duration: 5, firstFrameUrl: '', lastFrameUrl: LAST,
    referenceMode: 'first_frame'
  });
  assert.equal(p.metadata && p.metadata.last_frame_image, undefined);
});

test('H3 尾帧 - 帧图与参考图互斥保持：参考模式下不下发首/尾帧', () => {
  const p = buildVideoPayload({
    model: 'MiniMax-H3', prompt: '图1 与 图2', duration: 5,
    firstFrameUrl: FIRST, lastFrameUrl: LAST, referenceImages: [REF], referenceMode: 'reference'
  });
  assert.ok(Array.isArray(p.metadata.content));
  assert.equal(p.metadata.first_frame_image, undefined);
  assert.equal(p.metadata.last_frame_image, undefined);
  assert.equal(p.image, undefined);
});

test('Kling 尾帧 - 不受 H3 改动影响，尾帧仍写 metadata.last_frame_image + input_reference', () => {
  const p = buildVideoPayload({
    model: 'Kling-V3', prompt: 'x', duration: 5, size: '1280x720',
    firstFrameUrl: FIRST, lastFrameUrl: LAST
  });
  assert.equal(p.input_reference, FIRST);
  assert.equal(p.metadata.first_frame_image, FIRST);
  assert.equal(p.metadata.last_frame_image, LAST);
});

test('模型能力 - supportsLastFrame 仅 H3 / Kling 为真', () => {
  assert.equal(getVideoModelCapabilities('MiniMax-H3').supportsLastFrame, true);
  assert.equal(getVideoModelCapabilities('MiniMax-H3-2K').supportsLastFrame, true);
  assert.equal(getVideoModelCapabilities('Kling-V3').supportsLastFrame, true);
  assert.notEqual(getVideoModelCapabilities('omni-1.2-flash').supportsLastFrame, true);
  assert.notEqual(getVideoModelCapabilities('grok-imagine-video-1.5').supportsLastFrame, true);
});

test('聊天工具 - MiniMax H3 尾帧写 metadata.last_frame_image（不是裸 last_frame）', async () => {
  const calls = [];
  await requestVideoGeneration('https://relay.example/v1', 'key', {
    model: 'MiniMax-H3', prompt: '从 A 过渡到 B', duration: 5, size: '1280x720',
    image_url: FIRST, last_frame: LAST,
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return okJson({ url: 'https://cdn.example/tailframe.mp4' });
    }
  });
  assert.equal(calls.length, 1);
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.metadata.first_frame_image, FIRST);
  assert.equal(payload.metadata.last_frame_image, LAST);
  assert.equal('last_frame' in payload, false);
  assert.equal('aspect_ratio' in payload, false);
});

test('聊天工具 - MiniMax H3 只有尾帧没有首帧时本地抛错（不发包）', async () => {
  let called = false;
  await assert.rejects(
    () => requestVideoGeneration('https://relay.example/v1', 'key', {
      model: 'MiniMax-H3', prompt: 'x', duration: 5, last_frame: LAST,
      fetchFn: async () => { called = true; return okJson({ url: 'x' }); }
    }),
    /尾帧必须搭配首帧/
  );
  assert.equal(called, false);
});

test('聊天工具 - Kling 尾帧仍走裸 last_frame（不受 MiniMax 分支影响）', async () => {
  const calls = [];
  await requestVideoGeneration('https://relay.example/v1', 'key', {
    model: 'Kling-V3', prompt: 'x', duration: 5, size: '1280x720',
    image_url: FIRST, last_frame: LAST,
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return okJson({ url: 'https://cdn.example/kling.mp4' });
    }
  });
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.last_frame, LAST);
});
