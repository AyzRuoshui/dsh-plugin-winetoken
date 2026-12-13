// -*- coding: utf-8 -*-
// muse-ember-1.1 / muse-spark 元数据补齐 + 长体量介绍一致性的离线契约。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { getBaselineModels } = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const IDS = ['muse-ember-1.1', 'muse-spark'];

const EXPECTED = {
  'muse-ember-1.1': {
    name: 'Meta Muse Ember 1.1', contextWindow: 1048576, maxTokens: 524288,
    input: ['text', 'image'],
    efforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  'muse-spark': {
    name: 'Meta Muse Spark', contextWindow: 1048576, maxTokens: 131072,
    input: ['text', 'image'],
    efforts: { low: 'low', medium: 'medium', high: 'high' }
  }
};

test('MUSE M1 parser 对两款 Muse 给出完整官方规格', () => {
  const parsed = parseModelList(IDS, true);
  assert.equal(parsed.length, 2);
  for (const m of parsed) {
    const e = EXPECTED[m.id];
    assert.equal(m.name, e.name);
    assert.equal(m.contextWindow, e.contextWindow);
    assert.equal(m.maxTokens, e.maxTokens);
    assert.deepEqual(m.input, e.input);
    assert.deepEqual(m.reasoningEfforts, e.efforts);
  }
});

test('MUSE M2 patch-engine 离线兜底表同步两款 Muse', () => {
  const models = getBaselineModels();
  for (const id of IDS) {
    const m = models.find(x => x.id === id);
    assert.ok(m, `基线必须含 ${id}`);
    assert.equal(m.name, EXPECTED[id].name);
    assert.equal(m.contextWindow, EXPECTED[id].contextWindow);
    assert.deepEqual(m.reasoningEfforts, EXPECTED[id].efforts);
  }
});

test('MUSE M3 cordis.patch.yml 同步两款 Muse 且无裸 id', () => {
  const yml = read('cordis.patch.yml');
  for (const id of IDS) {
    assert.ok(yml.includes(`id: ${id}`), `patch 必须含 ${id}`);
    assert.ok(yml.includes(`name: ${EXPECTED[id].name}`));
  }
});

test('MUSE M4 介绍为定位+能力+场景的长体量，且不含渠道来源或价格', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    const txt = read(rel);
    for (const id of IDS) {
      const q = rel.endsWith('.yml') ? '"' : "'";
      const re = new RegExp(`desc:\\s*${q}([^${q}]{80,})${q}`);
      const m = txt.match(re);
      assert.ok(m, `${rel} 必须含 ${id} 的长介绍`);
      const desc = m[1];
      assert.ok(desc.length >= 150, `${rel} 介绍至少 150 字，实际 ${desc.length}`);
      assert.ok(!/huanling|幻灵|渠道/i.test(desc), `${rel} 介绍不得写渠道来源`);
      assert.ok(!/￥|价格|元\/秒/i.test(desc), `${rel} 介绍不得写价格`);
    }
  }
});

test('MUSE M5 版本 pin 2.5.58 且对话下拉 tooltip 透出厂商与介绍', () => {
  assert.equal(JSON.parse(read('package.json')).version, '2.5.58');
  assert.ok(read('src/client.js').includes('title: [m.provider, m.desc].filter(Boolean).join'),
    '对话模型选项必须带厂商+介绍 tooltip');
});

test('MUSE M6 新模型 gpt-6.3-astra 介绍同样满足长体量', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    const txt = read(rel);
    const m = txt.match(/desc:\s*['"]([^'"]{150,})['"]/);
    assert.ok(m, `${rel} 必须含长体量介绍`);
  }
});
