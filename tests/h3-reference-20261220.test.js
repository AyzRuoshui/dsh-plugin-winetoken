// H3 参考模式回归测试（2026-12-20，全程 mock、零真实生成）
const test = require('node:test');
const assert = require('node:assert/strict');
const { requestVideoGeneration } = require('../src/tool.js');
const okJson = (d) => ({ ok: true, json: async () => d });

test('H3 多图参考组装 metadata.content', async () => {
  const calls = [];
  await requestVideoGeneration('https://relay.example/v1', 'key', {
    model: 'MiniMax-H3', prompt: '@图1 和 @图2', duration: 10, size: '1280x720',
    reference_images: ['https://cdn.example/a.png', 'https://cdn.example/b.png'],
    reference_videos: ['https://cdn.example/v.mp4'],
    fetchFn: async (url, init) => { calls.push({ url, init }); return okJson({ url: 'https://cdn.example/out.mp4' }); }
  });
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.metadata.content[0].type, 'text');
  assert.deepEqual(payload.metadata.content.slice(1).map(i => i.role),
    ['reference_image', 'reference_image', 'reference_video']);
  assert.equal(payload.metadata.content[1].image_url.url, 'https://cdn.example/a.png');
  assert.equal('first_frame_image' in payload, false);
});

test('H3 参考模式与首帧互斥本地抛错不发包', async () => {
  let called = false;
  await assert.rejects(
    () => requestVideoGeneration('https://relay.example/v1', 'key', {
      model: 'MiniMax-H3', prompt: 'x', duration: 5,
      image_url: 'https://cdn.example/a.png',
      reference_images: ['https://cdn.example/b.png'],
      fetchFn: async () => { called = true; return okJson({ url: 'x' }); }
    }), /互斥/);
  assert.equal(called, false);
});

test('H3 参考图超 9 张本地抛错', async () => {
  await assert.rejects(
    () => requestVideoGeneration('https://relay.example/v1', 'key', {
      model: 'MiniMax-H3', prompt: 'x', duration: 5,
      reference_images: Array.from({ length: 10 }, (_, i) => `https://cdn.example/${i}.png`),
      fetchFn: async () => okJson({ url: 'x' })
    }), /最多 9 张/);
});

test('seedance-2.5 参考素材顶层直传', async () => {
  const calls = [];
  await requestVideoGeneration('https://relay.example/v1', 'key', {
    model: 'seedance-2.5', prompt: 'x', duration: 10, size: '1280x720',
    reference_images: ['https://cdn.example/a.png'],
    reference_videos: ['https://cdn.example/v.mp4'],
    reference_audios: ['https://cdn.example/a.mp3'],
    fetchFn: async (url, init) => { calls.push({ url, init }); return okJson({ url: 'https://cdn.example/out.mp4' }); }
  });
  const payload = JSON.parse(calls[0].init.body);
  assert.deepEqual(payload.reference_images, ['https://cdn.example/a.png']);
  assert.deepEqual(payload.reference_videos, ['https://cdn.example/v.mp4']);
  assert.deepEqual(payload.reference_audios, ['https://cdn.example/a.mp3']);
});

test('happywan 参考图超 50 张本地抛错', async () => {
  await assert.rejects(
    () => requestVideoGeneration('https://relay.example/v1', 'key', {
      model: 'happywan', prompt: 'x', duration: 10,
      reference_images: Array.from({ length: 51 }, (_, i) => `https://cdn.example/${i}.png`),
      fetchFn: async () => okJson({ url: 'x' })
    }), /最多 50 张/);
});
