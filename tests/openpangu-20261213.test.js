// -*- coding: utf-8 -*-
// openpangu-2.1-pro 上架离线基线契约（零网络、零模型调用、零凭据）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { getBaselineModels } = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');

const ID = 'openpangu-2.1-pro';

test('PG N1 内存兜底基线含模型且规格可查', () => {
  const m = getBaselineModels().find(x => x.id === ID);
  assert.ok(m, '基线必须含 openpangu-2.1-pro');
  assert.equal(m.name, 'openPangu-2.1-Pro');
  assert.equal(m.contextWindow, 524288, '512K 上下文（华为云 MaaS 官方）');
  assert.equal(m.maxTokens, 65536, '64K 输出（宿主压缩阈值修正：524288-65536-65536）');
  assert.deepEqual(m.input, ['text']);
  assert.deepEqual(m.reasoningEfforts, { low: 'low', medium: 'medium', high: 'high' });
});

test('PG N2 parser 按精确规格表解析，不落通用回退', () => {
  const parsed = parseModelList([ID], true);
  assert.equal(parsed.length, 1);
  const n = parsed[0];
  assert.equal(n.name, 'openPangu-2.1-Pro');
  assert.equal(n.contextWindow, 524288);
  assert.equal(n.maxTokens, 65536);
  assert.deepEqual(n.input, ['text']);
  assert.deepEqual(n.reasoningEfforts, { low: 'low', medium: 'medium', high: 'high' });
});

test('PG N3 cordis.patch.yml 宿主清单登记一致', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'cordis.patch.yml'), 'utf8');
  assert.ok(yml.includes('id: openpangu-2.1-pro'), 'patch 基线必须含该模型');
  assert.ok(yml.includes('name: openPangu-2.1-Pro'));
  assert.ok(yml.includes('contextWindow: 524288'));
  assert.ok(yml.includes('maxTokens: 65536'));
});

test('PG N4 三处基线源码均含该 id', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    const txt = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.ok(txt.includes(ID), `${rel} 必须含 ${ID}`);
  }
});

test('PG N5 版本 pin 为 2.5.72 且发布正文保留 ghproxy 加速地址', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '2.5.72');
  const release = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release.cjs'), 'utf8');
  assert.ok(release.includes('gh-proxy.com/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/'));
  assert.ok(release.includes('openpangu-2.1-pro'));
});
