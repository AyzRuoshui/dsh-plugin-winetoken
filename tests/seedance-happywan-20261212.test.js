// -*- coding: utf-8 -*-
/**
 * 2026-12-12 新增 seedance-2.5 / happywan 双视频模型的离线基线契约（零网络、零模型调用）。
 * 介绍体量约 180 字：定位句 + 能力展开 + 适用场景；不写渠道来源、不写价格。
 * manifest / New API models 表 / 插件基线 文案一致。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { calculateVideoPrice } = require('../src/canvas-pricing.js');
const { isNonChatModel } = require('../src/parser.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const CLIENT = read('src/client.js');
const TOOL = read('src/tool.js');
const RF = read('src/canvas-reactflow.js');
const PARSER = read('src/parser.js');

function fallbackDesc(source, id) {
  const m = source.match(new RegExp("id: '" + id + "',[\\s\\S]*?desc: '([^']+)'"));
  assert.ok(m, `视频基线必须含 ${id} 的 desc`);
  return m[1];
}

function assertIntroRule(text, id, strictSource = true) {
  assert.ok(text.length >= 150, `${id} 介绍体量不足 150 字（实际 ${text.length}）`);
  const banned = strictSource
    ? ['¥', '价格', '元/秒', '幻灵', 'WorkBuddy', '谷歌', 'OpenAI', 'Meta', '渠道']
    : ['¥', '价格', '元/秒', '幻灵', 'WorkBuddy', '渠道'];
  for (const word of banned) {
    assert.ok(!text.includes(word), `${id} 介绍不得出现「${word}」`);
  }
  assert.ok(text.includes('适合') || text.includes('场景'), `${id} 介绍必须写适用场景`);
}

test('S1 视频离线基线三处同步含双模型，介绍写足且不写渠道/价格', () => {
  for (const id of ['seedance-2.5', 'happywan']) {
    const desc = fallbackDesc(CLIENT, id);
    assertIntroRule(desc, id);
    assert.ok(RF.includes("id: '" + id + "'"), '画布回退基线必须含 ' + id);
    assert.ok(TOOL.includes("'" + id + "'"), '工具模型枚举必须含 ' + id);
    assert.equal(isNonChatModel(id), true, id + ' 必须从宿主对话模型过滤');
  }
  assert.ok(PARSER.includes('/^seedance-2\\.5$/i'), 'parser.js 需有 seedance 非对话黑名单');
  assert.ok(PARSER.includes('/^happywan$/i'), 'parser.js 需有 happywan 非对话黑名单');
});

test('S2 模型介绍与服务端 manifest / New API models 表一致', () => {
  const subPath = path.join(ROOT, '..', '..', 'wbhub', 'wbhub-scrub-fix', 'wbhub', 'subscription.py');
  assert.ok(fs.existsSync(subPath), '服务端 subscription.py 必须存在以核对文案');
  const sub = fs.readFileSync(subPath, 'utf8');
  const re = new RegExp('"(?:id":\\s*")?' + '([\\w.-]+)":\\s*\\{[\\s\\S]*?"desc":\\s*"([^"]+)"', 'g');
  // 视频条目用 "id": "..." 形态，单独按块取，避免与其他条目串行。
  function manifestDesc(id) {
    const block = sub.match(new RegExp('"id":\\s*"' + id + '",[\\s\\S]*?"desc":\\s*"([^"]+)"'));
    assert.ok(block, 'manifest 必须含 ' + id);
    return block[1];
  }
  for (const id of ['seedance-2.5', 'happywan']) {
    assert.equal(fallbackDesc(CLIENT, id), manifestDesc(id), id + ' 插件基线介绍必须与 manifest 逐字一致');
  }
  for (const id of ['gpt-6.3-astra', 'muse-ember-1.1', 'muse-spark']) {
    const block = sub.match(new RegExp('"' + id + '":\\s*\\{[\\s\\S]*?"desc":\\s*"([^"]+)"'));
    assert.ok(block, 'manifest 必须含 ' + id);
    // gpt / muse 的既有基线文案已上线：此处只强检体量与无价格、无渠道接入字样。
    assertIntroRule(block[1], id, false);
  }
});

test('S3 happywan 按分辨率计价，VIP 95 折 / SVIP 9 折，时长上限 45 秒', () => {
  const model = {
    id: 'happywan', costPerSec: 0.40, vipCostPerSec: 0.36,
    costPerSecByResolution: { '480p': 0.25, '720p': 0.40, '1080p': 0.70 },
    vipCostPerSecByResolution: { '480p': 0.225, '720p': 0.36, '1080p': 0.63 }
  };
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '854x480' }).totalPrice, 2.50);
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '1280x720' }).totalPrice, 4.00);
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '1920x1080' }).totalPrice, 7.00);
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '720p', isVip: true }).totalPrice, 3.80);
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '720p', isSvip: true }).totalPrice, 3.60);
  assert.equal(calculateVideoPrice(model, { duration: 45, resolution: '480p' }).totalPrice, 11.25);
  assert.equal(calculateVideoPrice({ id: 'seedance-2.5', costPerSec: 0.45, vipCostPerSec: 0.405 },
                                   { duration: 10 }).totalPrice, 4.50);
});

test('S4 双树关键文件逐字节一致', () => {
  const sibling = path.join(ROOT, '..',
    path.basename(ROOT) === 'dsh-winetoken' ? 'dsh-winetoken-public' : 'dsh-winetoken');
  if (!fs.existsSync(sibling)) return;
  for (const rel of ['src/client.js', 'src/canvas-pricing.js', 'src/canvas-reactflow.js',
                     'src/tool.js', 'src/parser.js', 'tests/seedance-happywan-20261212.test.js']) {
    const a = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    const bPath = path.join(sibling, rel);
    if (!fs.existsSync(bPath)) continue;
    const b = crypto.createHash('sha256').update(fs.readFileSync(bPath)).digest('hex');
    assert.equal(a, b, rel + ' 双树必须逐字节一致');
  }
});
