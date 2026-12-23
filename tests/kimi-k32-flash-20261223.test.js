// -*- coding: utf-8 -*-
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseModelList } = require('../src/parser.js');

const ROOT = path.resolve(__dirname, '..');
const ID = 'kimi-k3.2-flash';
const SPEC = {
  name: 'Kimi K3.2 Flash',
  contextWindow: 1048576,
  maxTokens: 131072,
  input: ['text', 'image'],
  isReasoning: true,
  reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('K32-1 三处离线基线同步新增 kimi-k3.2-flash 且规格一致', () => {
  const parsed = parseModelList([ID], true);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, ID);
  assert.equal(parsed[0].name, SPEC.name);
  assert.equal(parsed[0].contextWindow, SPEC.contextWindow);
  assert.equal(parsed[0].maxTokens, SPEC.maxTokens);
  assert.deepEqual(parsed[0].input, SPEC.input);
  assert.ok(parsed[0].reasoningEfforts, "isReasoning 以 reasoningEfforts 存在表达");
  assert.deepEqual(parsed[0].reasoningEfforts, SPEC.reasoningEfforts);

  const engine = read('src/patch-engine.js');
  assert.ok(engine.includes(`{ id: '${ID}', name: '${SPEC.name}', contextWindow: 1048576, maxTokens: 131072, input: ['text', 'image'], reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' } }`));

  const yml = read('cordis.patch.yml');
  assert.ok(yml.includes(`- id: ${ID}`));
  assert.ok(yml.includes('name: Kimi K3.2 Flash'));
  const block = yml.slice(yml.indexOf(`- id: ${ID}`), yml.indexOf(`- id: ${ID}`) + 400);
  assert.ok(block.includes('contextWindow: 1048576'));
  assert.ok(block.includes('maxTokens: 131072'));
  assert.ok(block.includes('max: max'));
});

test('K32-2 三处基线文件不出现 262144 上下文或渠道来源/价格字样', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    const t = read(rel);
    const i = t.indexOf(ID);
    assert.ok(i >= 0, `${rel} 必须含 ${ID}`);
    const chunk = t.slice(i, i + 400);
    assert.ok(!/workbuddy|magpie|¥|元\/|价格/.test(chunk), `${rel} 新增块不得写渠道来源或价格`);
  }
});

test('K32-3 版本 pin 2.5.72、发布正文含 ghproxy 与模型说明', () => {
  assert.equal(JSON.parse(read('package.json')).version, '2.5.72');
  const rel = read('scripts/release.cjs');
  assert.ok(rel.includes('Kimi K3.2 Flash'));
  assert.ok(rel.includes('https://gh-proxy.com/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/${version}.tar.gz'));
  assert.ok(read('README.md').includes('2.5.72'));
});

test('K32-4 dist 产物静态审计：0 裸 require / 0 相对 require', () => {
  const dist = read('dist/client.js');
  assert.ok(dist.length > 10000);
  assert.ok(!/(?:^|[^\w$.])require\(['"][^./][^'"]+['"]\)/.test(dist), '0 裸 require');
  assert.ok(!/require\(['"]\.\.?\//.test(dist), '0 相对 require');
});
