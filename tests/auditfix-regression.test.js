// -*- coding: utf-8 -*-
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  requestSingleImage,
  requestVideoGeneration
} = require('../src/tool.js');

function okJson(data) {
  return { ok: true, json: async () => data };
}

test('AuditFix 1 - Tool 生图按参考图能力路由，unsupported 明确拒绝', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return okJson({ data: [{ url: 'https://cdn.example/result.png' }] });
  };
  const image = 'data:image/png;base64,YWJj';

  await requestSingleImage('https://relay.example/v1', 'test-key', {
    model: 'sensenova-u1.5-lite', prompt: 'edit', size: '1024x1024', image_url: image, fetchFn
  });
  const sense = calls.at(-1);
  assert.match(sense.url, /\/images\/edits$/);
  assert.equal(JSON.parse(sense.init.body).images[0].image_url, image);

  await requestSingleImage('https://relay.example/v1', 'test-key', {
    model: 'gpt-image-2.6-flare', prompt: 'edit', size: '1024x1024', image_url: image, fetchFn
  });
  const gpt = calls.at(-1);
  assert.match(gpt.url, /\/images\/edits$/);
  assert.ok(gpt.init.body instanceof FormData);
  assert.equal(gpt.init.body.get('prompt'), 'edit');
  assert.ok(gpt.init.body.get('image'), 'GPT edits 使用 multipart 图片字段');

  await requestSingleImage('https://relay.example/v1', 'test-key', {
    model: 'nano-banana-2.1', prompt: 'edit', size: '1024x1024', image_url: image, quality: 'medium', fetchFn
  });
  const nano = calls.at(-1);
  assert.match(nano.url, /\/images\/generations$/);
  const nanoPayload = JSON.parse(nano.init.body);
  assert.deepEqual(nanoPayload.images, [{ url: image }]);
  assert.equal(nanoPayload.quality, 'medium');

  const callsBeforeReject = calls.length;
  await assert.rejects(
    requestSingleImage('https://relay.example/v1', 'test-key', {
      model: 'grok-imagine-image-2.0', prompt: 'edit', size: '1024x1024', image_url: image, fetchFn
    }),
    /不支持参考图输入/
  );
  assert.equal(calls.length, callsBeforeReject, '拦截前不得发送请求');
});

test('AuditFix 2 - Grok 视频统一传 aspect_ratio、小写 resolution 且不带 audio', async () => {
  const calls = [];
  await requestVideoGeneration('https://relay.example/v1', 'key', {
    model: 'grok-imagine-video-1.5', prompt: 'a shot', duration: 5,
    size: '1920x1080', aspect_ratio: '9:16',
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return okJson({ url: 'https://cdn.example/grok.mp4' });
    }
  });
  assert.equal(calls.length, 1);
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.resolution, '1080p');
  assert.equal(payload.aspect_ratio, '9:16');
  assert.equal('audio' in payload, false);
});

test('AuditFix 3 - 已删除的 gemini-imagen-3 不再进入客户端回退或工具说明', () => {
  for (const file of ['client.js', 'tool.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
    assert.equal(source.includes('gemini-imagen-3'), false, `${file} 不应引用已下架幽灵模型`);
  }
});
