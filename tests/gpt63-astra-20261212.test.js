// -*- coding: utf-8 -*-
// gpt-6.3-astra 上架 / gpt-6.2-astra 下架的离线基线契约（零网络、零模型调用）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { getBaselineModels } = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');

const NEW_ID = 'gpt-6.3-astra';
const OLD_ID = 'gpt-6.2-astra';

test('G63 N1 离线基线含 6.3 且规格照 6.2 现值平移', () => {
  const m = getBaselineModels().find(x => x.id === NEW_ID);
  assert.ok(m, '基线必须含 gpt-6.3-astra');
  assert.equal(m.name, 'GPT-6.3 Astra');
  assert.equal(m.contextWindow, 1050000);
  assert.equal(m.maxTokens, 128000);
  assert.deepEqual(m.input, ['text', 'image']);
  assert.deepEqual(m.reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'max' });
});

test('G63 N2 离线基线彻底移除 6.2', () => {
  const ids = new Set(getBaselineModels().map(x => x.id));
  assert.ok(!ids.has(OLD_ID), 'gpt-6.2-astra 必须已从基线兜底表移除');
});

test('G63 N3 parser 给 6.3 完整元数据，6.2 只剩通用回退', () => {
  const parsed = parseModelList([NEW_ID, OLD_ID], true);
  assert.equal(parsed.length, 2);
  const n = parsed.find(x => x.id === NEW_ID);
  assert.equal(n.name, 'GPT-6.3 Astra');
  assert.equal(n.contextWindow, 1050000);
  assert.equal(n.maxTokens, 128000);
  const o = parsed.find(x => x.id === OLD_ID);
  assert.equal(o.name, OLD_ID, '6.2 不再有品牌名，只剩通用回退名');
  assert.notEqual(o.contextWindow, 1050000, '6.2 不再沿用 1,050,000 规格元数据');
});

test('G63 N4 cordis.patch.yml 三处基线之一完成换模型', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'cordis.patch.yml'), 'utf8');
  assert.ok(yml.includes('id: gpt-6.3-astra'), 'patch 基线必须含 6.3');
  assert.ok(!yml.toLowerCase().includes(OLD_ID), 'patch 基线不得残留 6.2');
});

test('G63 N5 源码三处大小写不敏感检索 6.2 零命中', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    const txt = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').toLowerCase();
    assert.ok(!txt.includes(OLD_ID), `${rel} 不得残留 6.2`);
    assert.ok(txt.includes(NEW_ID), `${rel} 必须含 6.3`);
  }
});

test('G63 N6 版本 pin 为 2.5.72 且发布正文含 ghproxy 加速地址', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '2.5.72');
  const release = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release.cjs'), 'utf8');
  assert.ok(release.includes('gh-proxy.com/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/'),
    'Release 正文必须带 ghproxy 国内加速地址');
});
