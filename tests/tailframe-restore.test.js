// -*- coding: utf-8 -*-
// H3 尾帧客户端恢复回归测试（2026-12-10，全程 mock、零真实生成）
const test = require('node:test');
const assert = require('node:assert/strict');

const { requestVideoGeneration } = require('../src/tool.js');

const FIRST = 'data:image/png;base64,cG5n';
const LAST = 'data:image/png;base64,cG5n2';

function okJson(data) {
  return { ok: true, json: async () => data };
}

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
