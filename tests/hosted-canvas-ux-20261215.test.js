// -*- coding: utf-8 -*-
// 站内画布加载体验回归（v2.5.63）：慢网络下不得硬拆 iframe、不判死失败，
// 必须给持续等待 + 已等待秒数 + 重试/系统浏览器/旧版工坊出口；失败态须有旧版工坊直达。
// 背景：旧逻辑 12s 加载超时直接 setStatus('failed') 并卸载已加载一半的 iframe，
// 用户只看到「画布加载超时或网络不可用」的失败页，无出口。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '../src/client.js'), 'utf8');
const start = SRC.indexOf('function HostedCanvasPage');
const end = SRC.indexOf('// 3. 原生账户', start);
assert.ok(start > 0 && end > start, 'HostedCanvasPage 区域必须可定位');
const region = SRC.slice(start, end);

test('UX1 - 旧硬失败文案与 12s 拆页逻辑已移除', () => {
  assert.doesNotMatch(region, /画布加载超时或网络不可用/, '不得保留 12s 超时失败文案');
  assert.doesNotMatch(region, /\}, 12000\)/, '不得保留 12000ms 硬超时拆页');
  assert.doesNotMatch(region, /\}, 4000\)/, '握手不得再 4s 硬判失败');
});

test('UX2 - 握手慢响应只软提示（20s），不 setStatus failed', () => {
  const hsStart = region.indexOf('handshakeTimer.current = setTimeout');
  const hsEnd = region.indexOf('loadTimer.current = setTimeout', hsStart);
  assert.ok(hsStart > 0 && hsEnd > hsStart, '握手定时器必须在位');
  const hsBlock = region.slice(hsStart, hsEnd);
  assert.match(hsBlock, /\}, 20000\)/, '握手软窗口须为 20s');
  assert.doesNotMatch(hsBlock, /setStatus\('failed'\)/, '握手慢响应不得判失败');
  assert.match(hsBlock, /setSlowHint\(true\)/, '安全模式慢响应应触发慢加载提示');
});

test('UX3 - 慢加载提示（30s）只提醒不卸载，文案明确不会中断', () => {
  assert.match(region, /\}, 30000\)/, '慢加载提示须为 30s');
  assert.match(region, /不会中断/, '提示文案须明示页面不会中断');
  assert.match(region, /setSlowHint\(true\)/, '慢加载须触发提示条');
});

test('UX4 - 已等待秒数走字且状态栏切加载较慢', () => {
  assert.match(region, /setLoadSecs/, '须有已等待秒数状态');
  assert.match(region, /loadSecs >= 20/, '20s 后状态栏须切慢加载态');
  assert.match(region, /加载较慢（/, '状态栏须显示加载较慢与秒数');
  assert.match(region, /clearInterval\(tickTimer/, '秒数定时器须在卸载时清理');
});

test('UX5 - 慢加载提示条含继续等待/重试/系统浏览器/旧版工坊出口', () => {
  const barIdx = region.indexOf("'继续等待'");
  assert.ok(barIdx > 0, '慢加载提示条须含继续等待');
  const bar = region.slice(Math.max(0, barIdx - 1200), barIdx + 1200);
  for (const label of ['继续等待', '重试', '系统浏览器打开', '旧版工坊']) {
    assert.ok(bar.includes(`'${label}'`), `提示条须含按钮：${label}`);
  }
});

test('UX6 - 失败态给旧版工坊与系统浏览器直达（不再只有重新加载）', () => {
  const failIdx = region.indexOf('画布暂时无法加载');
  assert.ok(failIdx > 0, '失败态必须在位');
  const failBlock = region.slice(failIdx, failIdx + 1800);
  assert.match(failBlock, /onClick: retry/, '失败态须保留重新加载');
  assert.match(failBlock, /onClick: useLegacy/, '失败态须有旧版工坊直达');
  assert.match(failBlock, /onClick: openExternal/, '失败态须有系统浏览器打开');
  assert.match(failBlock, /旧版工坊/, '失败态按钮文案须含旧版工坊');
});

test('UX7 - 重试带缓存 bust 参数且重置秒数与提示', () => {
  assert.match(region, /&_r=/, '重试后 src 须带 _r 缓存 bust 参数');
  assert.match(region, /setLoadSecs\(0\)/, '重试须重置已等待秒数');
  assert.match(region, /setSlowHint\(false\)/, '重试/连上须收起慢加载提示');
});
