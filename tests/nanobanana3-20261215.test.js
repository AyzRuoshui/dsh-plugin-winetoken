// -*- coding: utf-8 -*-
// NB3（nano-banana-3）放开回归：站内画布/工坊/工具三端对 nano 家族的识别不得再只认 2.1。
// 背景：服务端 manifest 与价目页已上架 nano-banana-3，但插件基线与三处 nano 分支正则
// 只匹配 nano-banana-2.1，NB3 带参考图时会被判「不支持参考图」或丢参考图。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const client = require('../src/client.js');
const { requestSingleImage } = require('../src/tool.js');
const { getImageModelCapabilities } = require('../src/canvas-reactflow.js');

function okJson(data) {
  return { ok: true, json: async () => data };
}

test('NB3-1 - 离线兜底清单含 nano-banana-3（client 与 canvas-reactflow）', () => {
  const clientSrc = fs.readFileSync(path.join(__dirname, '../src/client.js'), 'utf8');
  const reactSrc = fs.readFileSync(path.join(__dirname, '../src/canvas-reactflow.js'), 'utf8');
  assert.match(clientSrc, /id: 'nano-banana-3',\s*\n\s*name: 'Nano Banana 3',\s*\n\s*tag: '谷歌出图',\s*\n\s*price: 0\.03,\s*\n\s*vipPrice: 0\.027/);
  assert.match(clientSrc, /Nano Banana 3 是 Google 新一代图像创作模型/);
  assert.match(reactSrc, /\{ id: 'nano-banana-3', name: 'Nano Banana 3', tag: '谷歌出图', price: 0\.03, vipPrice: 0\.027, singleNOnly: true, qualities: \['1K', '2K', '4K'\] \}/);
});

test('NB3-2 - validateImageModelSupport 对 NB3 带参考图放行 flow-relay-generations', () => {
  const nb3 = client.validateImageModelSupport('nano-banana-3', true);
  assert.equal(nb3.supported, true);
  assert.equal(nb3.protocol, 'flow-relay-generations');
  assert.equal(nb3.maxReferenceImages, 5);
  // 2.1 口径不变
  assert.equal(client.validateImageModelSupport('nano-banana-2.1', true).protocol, 'flow-relay-generations');
  // 无参考图仍走普通 generations 预检
  assert.equal(client.validateImageModelSupport('nano-banana-3', false).protocol, 'generations');
});

test('NB3-3 - buildImageRequest：NB3 无参考图走 generations 且 medium/high 画质映射透传', () => {
  const high = client.buildImageRequest({
    baseUrl: 'https://relay.example/v1', apiKey: 'key', model: 'nano-banana-3',
    prompt: 'p', size: '1008x1344', quality: 'high'
  });
  assert.match(high.url, /\/images\/generations$/);
  assert.equal(high.payload.model, 'nano-banana-3');
  assert.equal(high.payload.quality, 'high');
  assert.equal(high.payload.response_format, 'url');
  assert.equal('images' in high.payload, false, '无参考图不得带 images 字段');

  const twoK = client.buildImageRequest({
    baseUrl: 'https://relay.example/v1', apiKey: 'key', model: 'nano-banana-3',
    prompt: 'p', size: '1344x1008', quality: '2k'
  });
  assert.equal(twoK.payload.quality, 'medium');
});

test('NB3-4 - buildImageRequest：NB3 带参考图走 generations + images[{url}]（不得走 edits multipart）', () => {
  const refs = Array.from({ length: 6 }, (_, i) => `data:image/png;base64,ref${i}`);
  const req = client.buildImageRequest({
    baseUrl: 'https://relay.example/v1', apiKey: 'key', model: 'nano-banana-3',
    prompt: 'edit', size: '1008x1344', n: 1, referenceSlots: refs, quality: 'medium'
  });
  assert.match(req.url, /\/images\/generations$/);
  assert.doesNotMatch(req.url, /\/images\/edits$/);
  assert.equal(req.isMultipart, false);
  assert.equal(req.payload.images.length, 5, '参考图按上限 5 裁剪');
  assert.deepEqual(req.payload.images[0], { url: refs[0] });
  assert.equal(req.payload.quality, 'medium');
});

test('NB3-5 - tool.requestSingleImage：NB3 带参考图走 generations JSON 且不丢图', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return okJson({ data: [{ url: 'https://cdn.example/result.png' }] });
  };
  const image = 'data:image/png;base64,YWJj';
  const out = await requestSingleImage('https://relay.example/v1', 'test-key', {
    model: 'nano-banana-3', prompt: 'edit', size: '1024x1024', image_url: image, quality: '2k', fetchFn
  });
  assert.equal(out, 'https://cdn.example/result.png');
  const call = calls.at(-1);
  assert.match(call.url, /\/images\/generations$/);
  const payload = JSON.parse(call.init.body);
  assert.deepEqual(payload.images, [{ url: image }]);
  assert.equal(payload.quality, 'medium');

  // 无参考图：普通 generations，不带 images
  await requestSingleImage('https://relay.example/v1', 'test-key', {
    model: 'nano-banana-3', prompt: 'txt', size: '1024x1024', quality: '4k', fetchFn
  });
  const plain = JSON.parse(calls.at(-1).init.body);
  assert.equal('images' in plain, false);
  assert.equal(plain.quality, 'high');
});

test('NB3-6 - canvas-reactflow 能力推断：NB3 兜底比例含 3:4 / 4:3 七画幅', () => {
  const caps = getImageModelCapabilities({ id: 'nano-banana-3' });
  for (const r of ['1:1', '16:9', '9:16', '4:3', '3:4', '2:3', '3:2']) {
    assert.ok(caps.aspectRatios.includes(r), `NB3 应含比例 ${r}`);
  }
  assert.deepEqual(caps.qualityOptions, ['1K', '2K', '4K']);
});

test('NB3-7 - 三端源码门禁：nano 分支不再只认 2.1', () => {
  const clientSrc = fs.readFileSync(path.join(__dirname, '../src/client.js'), 'utf8');
  const toolSrc = fs.readFileSync(path.join(__dirname, '../src/tool.js'), 'utf8');
  const reactSrc = fs.readFileSync(path.join(__dirname, '../src/canvas-reactflow.js'), 'utf8');
  // 旧的单点门禁形态不得残留
  assert.doesNotMatch(clientSrc, /includes\('nano-banana-2\.1'\)/);
  assert.doesNotMatch(reactSrc, /includes\('nano-banana-2\.1'\)/);
  assert.doesNotMatch(toolSrc, /\/nano-banana-2\\\.1\/i\.test\(payload\.model\)/);
  assert.doesNotMatch(clientSrc, /\/nano-banana-2\\\.1\/i\.test\(model\)/);
  // 新门禁形态在位
  assert.match(clientSrc, /includes\('nano-banana-'\)/);
  assert.match(clientSrc, /\/nano-banana-\(\?:3\|2\\\.1\)\/i\.test\(model\)/);
  assert.equal((toolSrc.match(/nano-banana-\(\?:3\|2\\\.1\)/g) || []).length >= 2, true);
  assert.match(reactSrc, /includes\('nano-banana-'\)/);
  // 工具介绍示例含 NB3
  assert.match(toolSrc, /nano-banana-2\.1、nano-banana-3/);
});
