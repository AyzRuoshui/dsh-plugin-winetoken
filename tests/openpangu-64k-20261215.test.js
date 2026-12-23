// -*- coding: utf-8 -*-
// openpangu-2.1-pro 输出 384K→64K 压缩阈值修复离线契约（零网络、零模型调用、零凭据）。
// 根因：contextWindow 524288 - maxTokens 393216 - headroom 65536 = 压缩阈值仅 65536，
// 会话 68K 即触发死循环压缩；改 64K 后阈值回到 524288-65536-65536=458752。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { getBaselineModels } = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');

const ID = 'openpangu-2.1-pro';
const ROOT = path.join(__dirname, '..');

test('PG64K N1 内存兜底基线输出 64K 且上下文不变', () => {
  const m = getBaselineModels().find(x => x.id === ID);
  assert.ok(m, '基线必须含 openpangu-2.1-pro');
  assert.equal(m.contextWindow, 524288, '512K 上下文保持不变');
  assert.equal(m.maxTokens, 65536, '输出 384K→64K');
  assert.deepEqual(m.input, ['text']);
  assert.deepEqual(m.reasoningEfforts, { low: 'low', medium: 'medium', high: 'high' });
});

test('PG64K N2 parser 精确规格表输出 64K', () => {
  const parsed = parseModelList([ID], true);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].maxTokens, 65536);
});

test('PG64K N3 cordis.patch.yml 宿主清单登记 64K', () => {
  const yml = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
  const block = yml.split('- id: openpangu-2.1-pro')[1].split('- id:')[0];
  assert.ok(block.includes('maxTokens: 65536'), 'openpangu 块必须登记 maxTokens: 65536');
  assert.ok(!block.includes('393216'), 'openpangu 块不得残留 393216');
});

test('PG64K N4 三处基线源码 openpangu 块不得残留 384K 值', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js']) {
    const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
    const idx = lines.findIndex(l => l.includes(ID));
    assert.ok(idx >= 0, `${rel} 必须含 ${ID}`);
    const indent = /^\s*/.exec(lines[idx])[0].length;
    const block = [lines[idx]];
    for (let i = idx + 1; i < lines.length; i++) {
      if (lines[i].trim() !== '' && /^\s*/.exec(lines[i])[0].length <= indent) break;
      block.push(lines[i]);
    }
    const txt = block.join('\n');
    assert.ok(txt.includes('maxTokens: 65536'), `${rel} openpangu 块必须含 maxTokens: 65536`);
    assert.ok(!txt.includes('393216'), `${rel} openpangu 块不得残留 393216`);
  }
});

test('PG64K N5 相邻 DeepSeek 384K 基线不受误伤', () => {
  for (const id of ['deepseek-v4-pro', 'deepseek-v4.1-flash']) {
    const m = getBaselineModels().find(x => x.id === id);
    assert.ok(m, `基线必须含 ${id}`);
    assert.equal(m.maxTokens, 393216, `${id} 保持 384K 不动`);
  }
});

test('PG64K N6 版本 pin 2.5.72 且发布正文保留 ghproxy 加速地址', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '2.5.72');
  const release = fs.readFileSync(path.join(ROOT, 'scripts', 'release.cjs'), 'utf8');
  assert.ok(release.includes('gh-proxy.com/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/'));
  assert.ok(release.includes(ID));
});
