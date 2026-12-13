// -*- coding: utf-8 -*-
// v2.5.54：分组折扣同步 + DSH 0.3.0 止血回归（零网络、零模型调用）。
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { calculateImagePrice, calculateVideoPrice } = require('../src/canvas-pricing.js');

const ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

test('生图：VIP 95 折按原价现算，SVIP/Super 用 9 折价 vipPrice', () => {
  const model = { id: 'gpt-image-2.6-flare', price: 0.20, vipPrice: 0.18 };
  assert.equal(calculateImagePrice(model, { count: 1 }).unitPrice, 0.20);
  assert.equal(calculateImagePrice(model, { count: 1, isVip: true }).unitPrice, 0.19);
  assert.equal(calculateImagePrice(model, { count: 1, isSvip: true }).unitPrice, 0.18);
  assert.equal(calculateImagePrice(model, { count: 1, isSuper: true }).unitPrice, 0.18);
  assert.equal(calculateImagePrice(model, { count: 2, isVip: true }).totalPrice, 0.38);
});

test('生视频：VIP 95 折按原价现算，SVIP/Super 用 9 折价 vipCostPerSec', () => {
  const model = { id: 'MiniMax-H3', costPerSec: 0.12, vipCostPerSec: 0.108 };
  assert.equal(calculateVideoPrice(model, { duration: 5 }).totalPrice, 0.60);
  assert.equal(calculateVideoPrice(model, { duration: 10, isVip: true }).totalPrice, 1.14);
  assert.equal(calculateVideoPrice(model, { duration: 10, isSvip: true }).totalPrice, 1.08);
  assert.equal(calculateVideoPrice(model, { duration: 10, isSuper: true }).totalPrice, 1.08);
});

test('三档后缀价：happywan 分辨率 9 折价，VIP 仍按 95 折', () => {
  const model = {
    id: 'happywan', costPerSecByResolution: { '480p': 0.25, '720p': 0.40, '1080p': 0.70 },
    vipCostPerSecByResolution: { '480p': 0.225, '720p': 0.36, '1080p': 0.63 }
  };
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '854x480', isSvip: true }).totalPrice, 2.25);
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '720p', isVip: true }).totalPrice, 3.80);
  assert.equal(calculateVideoPrice(model, { duration: 10, resolution: '1920x1080', isSuper: true }).totalPrice, 6.30);
});

test('离线兜底价与服务端折率均按 9 折 / 95 折口径，无残留 8 折价', () => {
  const client = read('src/client.js');
  const pricing = read('src/canvas-pricing.js');
  for (const bad of ['vipPrice: 0.16,', 'vipPrice: 0.24,', 'vipPrice: 0.40,', 'vipPrice: 0.024,',
                     'vipPricePerSecond: 0.096,', 'vipPricePerSecond: 0.064,', 'vipPricePerSecond: 0.32,']) {
    assert.equal(client.includes(bad), false, '残留 8 折价: ' + bad);
  }
  assert.equal(client.includes('const discountRatio = (isSuper || isSvip) ? 0.9 : (billing.subGroup === \'vip\' ? 0.95 : 1.0);'), true);
  assert.equal(pricing.includes('basePrice * 0.95'), true);
  assert.equal(pricing.includes('baseSecPrice * 0.95'), true);
  assert.equal(pricing.includes('8 折价'), false);
});

test('package.json：DSH 0.3.0 止血上界 + 版本 2.5.54 + 更新脚本在位', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '2.5.54');
  assert.equal(pkg.dsh.engines.dsh, '>=0.2.2-rc.2 <0.3.0-0');
  assert.ok(pkg.scripts['update:check']);
  assert.ok(pkg.scripts['update:install']);
  const readme = read('README.md');
  assert.equal(readme.includes('0.3.0 适配中，暂勿升级宿主'), true);
  assert.equal(readme.includes('从下一版起生效'), true);
});

test('双树关键文件逐字节一致（折扣 / 更新 / 基线）', () => {
  const sibling = path.join(ROOT, '..',
    path.basename(ROOT) === 'dsh-winetoken' ? 'dsh-winetoken-public' : 'dsh-winetoken');
  if (!fs.existsSync(sibling)) return;
  for (const rel of ['package.json', 'README.md', 'src/client.js', 'src/canvas-pricing.js',
                     'src/canvas-reactflow.js', 'src/parser.js', 'src/updater.js',
                     'src/update-client.js', 'src/index.js', 'scripts/release.cjs',
                     'scripts/tar-util.cjs', 'scripts/safe_install.cjs',
                     'tests/discount-v2554-20261213.test.js', 'tests/updater-v2554-20261213.test.js',
                     'tests/minimaxcode-20261213.test.js']) {
    const a = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    const bPath = path.join(sibling, rel);
    if (!fs.existsSync(bPath)) continue;
    const b = crypto.createHash('sha256').update(fs.readFileSync(bPath)).digest('hex');
    assert.equal(a, b, rel + ' 双树必须逐字节一致');
  }
});
