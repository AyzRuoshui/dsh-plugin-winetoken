// -*- coding: utf-8 -*-
// NB3（nano-banana-3）放开回归：聊天工具与基线对 nano 家族的识别不得只认 2.1。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { requestSingleImage } = require('../src/tool.js');

function okJson(data) {
  return { ok: true, json: async () => data };
}

test('NB3-1 - 离线兜底清单含 nano-banana-3（client.js）', () => {
  const clientSrc = fs.readFileSync(path.join(__dirname, '../src/client.js'), 'utf8');
  assert.match(clientSrc, /id: 'nano-banana-3',\s*\n\s*name: 'Nano Banana 3',\s*\n\s*tag: '谷歌出图',\s*\n\s*price: 0\.03,\s*\n\s*vipPrice: 0\.027/);
  assert.match(clientSrc, /Nano Banana 3 是 Google 新一代图像创作模型/);
});

test('NB3-2 - tool.requestSingleImage：NB3 带参考图走 generations JSON 且不丢图', async () => {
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

test('NB3-3 - tool.js 源码门禁：nano 分支不再只认 2.1 且工具说明含 NB3', () => {
  const toolSrc = fs.readFileSync(path.join(__dirname, '../src/tool.js'), 'utf8');
  assert.doesNotMatch(toolSrc, /\/nano-banana-2\\\.1\/i\.test\(payload\.model\)/);
  assert.equal((toolSrc.match(/nano-banana-\(\?:3\|2\\\.1\)/g) || []).length >= 2, true);
  assert.match(toolSrc, /nano-banana-2\.1、nano-banana-3/);
});
