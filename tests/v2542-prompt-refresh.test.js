// -*- coding: utf-8 -*-
/**
 * v2.5.42 B 项回归：保存成功后「宿主当前使用另一把密钥」提示即时一致。
 *
 * 方法：从真实 src/client.js 源码中按 marker 抽取 refreshHostMismatch / handleSaveKey 函数体，
 * 在注入桩的 vm 上下文执行，断言真实源码的状态迁移（不是另写一份等价实现，杜绝假绿）。
 * 覆盖范围：挂载校验、保存成功即时清除 + 异步复核、失败分支不误清、卸载后异步回读不写状态。
 * 同时静态守住 v2.5.41 已验收的保存语义锚点不被本项改动触碰。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC_CLIENT = path.resolve(__dirname, '..', 'src', 'client.js');
const REFRESH_MARKER = 'const refreshHostMismatch = async (isAlive) => {';
const SAVE_MARKER = 'const handleSaveKey = async () => {';

function extractArrowBody(src, marker) {
  const i = src.indexOf(marker);
  assert.ok(i >= 0, `源码找不到函数标记: ${marker}`);
  const open = src.indexOf('{', i);
  assert.ok(open > i, `函数标记后找不到左花括号: ${marker}`);
  let depth = 0, str = null, esc = false, line = false, block = false;
  for (let j = open; j < src.length; j++) {
    const c = src[j], n = src[j + 1];
    if (line) { if (c === '\n') line = false; continue; }
    if (block) { if (c === '*' && n === '/') { block = false; j++; } continue; }
    if (str) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === str) str = null;
      continue;
    }
    if (c === '/' && n === '/') { line = true; j++; continue; }
    if (c === '/' && n === '*') { block = true; j++; continue; }
    if (c === '"' || c === "'" || c === '`') { str = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, j);
    }
  }
  throw new Error(`函数括号不平衡: ${marker}`);
}

function compileRealFn(src, marker, params, globals) {
  const body = extractArrowBody(src, marker);
  const fnSrc = `async function __realFn(${params.join(',')}) {${body}}`;
  const ctx = Object.assign({ console: { log() {}, warn() {}, error() {} }, Promise }, globals);
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx, { filename: 'src/client.js#extracted' });
  return ctx.__realFn;
}

function makeSaveGlobals(overrides = {}) {
  return Object.assign({
    keyInput: '  new-key  ',
    WineTokenCredentialBridge: {
      saveKey: async () => ({ success: true, status: 'ok' }),
      verifyHostKey: async () => ({ status: 'ok' })
    },
    setHostMismatch() {},
    refreshHostMismatch: async () => {},
    setCurrentKey() {},
    setKeyInput() {},
    setShowKeyInput() {},
    setStatusTip() {},
    updateBilling: async () => {},
    WineTokenManifestManager: { fetchManifest() {} },
    setTimeout() {}
  }, overrides);
}

// 用例 1：源码级 —— 统一刷新入口覆盖四条路径，v2.5.41 保存语义锚点完好
test('v2542 B - 源码级：refreshHostMismatch 覆盖挂载/保存/清空/同步，v2.5.41 保存语义不动', () => {
  const src = fs.readFileSync(SRC_CLIENT, 'utf8');
  assert.match(src, /const refreshHostMismatch = async/, '应有统一刷新入口');
  const calls = src.match(/refreshHostMismatch\s*\(/g) || [];
  assert.ok(calls.length >= 4, `挂载/保存/清空/同步四处均应调用，实际 ${calls.length} 处`);
  // v2.5.41 已验收语义的关键锚点（本项只动 UI 状态层，这些必须原样保留）
  for (const anchor of [
    "apiKeyEnv='WINETOKEN_API_KEY'",
    "reason: 'readback-mismatch'",
    "reason: 'revision-conflict'",
    'hostKeyStillOld',
    'expect.apiKeyEnv'
  ]) {
    assert.ok(src.includes(anchor), `v2.5.41 保存语义锚点丢失: ${anchor}`);
  }
});

// 用例 2：refreshHostMismatch 的逐字段判据
test('v2542 B - refreshHostMismatch：mismatch 置真、ok 置假、skipped/脱敏不误报', async () => {
  const src = fs.readFileSync(SRC_CLIENT, 'utf8');
  const cases = [
    { verify: { status: 'mismatch', localKey: 'host-old' }, expect: true },
    { verify: { status: 'mismatch', localKey: '' }, expect: false },
    { verify: { status: 'ok', localKey: 'k' }, expect: false },
    { verify: { status: 'skipped' }, expect: false },
    { verify: null, expect: false }
  ];
  for (const tc of cases) {
    const written = [];
    const fn = compileRealFn(src, REFRESH_MARKER, ['isAlive'], {
      WineTokenCredentialBridge: { verifyHostKey: async () => tc.verify },
      setHostMismatch: (v) => written.push(v)
    });
    await fn();
    assert.deepEqual(written, [tc.expect], `verify=${JSON.stringify(tc.verify)} 的置位不符`);
  }
});

// 用例 3：卸载后异步回读不写状态
test('v2542 B - 卸载后异步回读不写状态（isAlive 守卫）', async () => {
  const src = fs.readFileSync(SRC_CLIENT, 'utf8');
  const written = [];
  const fn = compileRealFn(src, REFRESH_MARKER, ['isAlive'], {
    WineTokenCredentialBridge: { verifyHostKey: async () => ({ status: 'mismatch', localKey: 'k' }) },
    setHostMismatch: (v) => written.push(v)
  });
  await fn(() => false);
  assert.deepEqual(written, [], '已卸载时不得写 hostMismatch');
});

// 用例 4：保存成功 —— 同步清 mismatch（在文案之前，避免闪烁）+ 异步复核
test('v2542 B - saveKey 成功：同步清 mismatch 并异步复核（同一次挂载内即时一致）', async () => {
  const src = fs.readFileSync(SRC_CLIENT, 'utf8');
  const calls = [];
  const fn = compileRealFn(src, SAVE_MARKER, [], makeSaveGlobals({
    setHostMismatch: (v) => calls.push(['setHostMismatch', v]),
    refreshHostMismatch: async () => { calls.push(['refreshHostMismatch']); },
    setStatusTip: (v) => calls.push(['setStatusTip', v]),
    setCurrentKey: (v) => calls.push(['setCurrentKey', v]),
    setKeyInput: (v) => calls.push(['setKeyInput', v]),
    setShowKeyInput: (v) => calls.push(['setShowKeyInput', v]),
    updateBilling: async () => { calls.push(['updateBilling']); },
    WineTokenManifestManager: { fetchManifest: () => calls.push(['fetchManifest']) }
  }));
  await fn();

  const mismatchIdx = calls.findIndex(c => c[0] === 'setHostMismatch');
  const tipIdx = calls.findIndex(c => c[0] === 'setStatusTip');
  assert.ok(mismatchIdx >= 0, '保存成功必须清除旧 mismatch 快照');
  assert.deepEqual(calls[mismatchIdx], ['setHostMismatch', false]);
  assert.ok(mismatchIdx < tipIdx, '同步清除须在状态文案之前，避免旧提示闪一下');
  assert.ok(calls.some(c => c[0] === 'refreshHostMismatch'), '保存成功应异步复核兜底外部 revision 变动');
  assert.equal(calls.filter(c => c[0] === 'setHostMismatch').length, 1, '只清一次，不重复置位');
  assert.deepEqual(calls.find(c => c[0] === 'setCurrentKey'), ['setCurrentKey', 'new-key']);
});

// 用例 5：失败分支 —— 如实保留提示，不得被新逻辑误清成一致
test('v2542 B - saveKey 失败分支：不清 mismatch、不复核、保留原文案', async () => {
  const src = fs.readFileSync(SRC_CLIENT, 'utf8');
  const failures = [
    { success: false, hostKeyStillOld: true, warning: '宿主配置未确认写入' },
    { success: false, status: 'local-only', warning: '本地已保存，宿主未确认' },
    { success: false, reason: 'readback-mismatch', error: '回读不一致' },
    { success: false, reason: 'settings-timeout', error: '超时' }
  ];
  for (const res of failures) {
    const calls = [];
    const fn = compileRealFn(src, SAVE_MARKER, [], makeSaveGlobals({
      WineTokenCredentialBridge: {
        saveKey: async () => res,
        verifyHostKey: async () => ({ status: 'mismatch', localKey: 'old' })
      },
      setHostMismatch: (v) => calls.push(['setHostMismatch', v]),
      refreshHostMismatch: async () => { calls.push(['refreshHostMismatch']); },
      setStatusTip: (v) => calls.push(['setStatusTip', v])
    }));
    await fn();
    assert.equal(calls.some(c => c[0] === 'setHostMismatch'), false, `失败分支 ${JSON.stringify(res)} 不得清 mismatch`);
    assert.equal(calls.some(c => c[0] === 'refreshHostMismatch'), false, `失败分支 ${JSON.stringify(res)} 不得复核`);
    assert.ok(calls.some(c => c[0] === 'setStatusTip'), `失败分支 ${JSON.stringify(res)} 应保留/提示原文案`);
  }
});

// 用例 6：空输入仍走原文案，且不动 mismatch
test('v2542 B - 空 key 输入：保留原文案，不触碰 mismatch', async () => {
  const src = fs.readFileSync(SRC_CLIENT, 'utf8');
  const calls = [];
  const fn = compileRealFn(src, SAVE_MARKER, [], makeSaveGlobals({
    keyInput: '   ',
    setHostMismatch: (v) => calls.push(['setHostMismatch', v]),
    refreshHostMismatch: async () => { calls.push(['refreshHostMismatch']); },
    setStatusTip: (v) => calls.push(['setStatusTip', v])
  }));
  await fn();
  assert.deepEqual(calls, [['setStatusTip', '请输入有效的 API Key']]);
});
