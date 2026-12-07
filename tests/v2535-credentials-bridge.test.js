// -*- coding: utf-8 -*-
/**
 * v2.5.35 账户中心密钥回填修复回归测试。
 *
 * 根因：configEditor 只在 boot/host 侧 provide，客户端 ctx.get('configEditor')
 * 恒为 undefined；客户端等价通道是 ctx.remote.credentials。
 *
 * 纪律：
 *  - 用例必须从真实 plugin.apply(ctx) 走通，ctx 桩按真机客户端服务表建模：
 *    有 ctx.get（查不到返回 undefined），但没有 configEditor；remote.credentials 分「在/不在」两版。
 *  - 宿主 require 使用 tests/helpers/host-require-stub.cjs 的忠实桩，绝不用万能 require。
 *  - 只用合成假 key，任何真实密钥不得进入本文件。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { makeHostRequire } = require('./helpers/host-require-stub.cjs');

const CLIENT_SRC = path.resolve(__dirname, '..', 'src', 'client.js');
const DIST_CLIENT = path.resolve(__dirname, '..', 'dist', 'client.js');
const KEY_SAMPLE = 'sk-v2535-fake-key';
const realRequire = require;

/**
 * 在带 module + window.__ModuleLoader__ 的 VM 沙箱里加载 src/client.js：
 *  - module.exports 取 WineTokenCredentialBridge（saveKey/clearKey 真实实现）；
 *  - __ModuleLoader__ 登记 factory，调用 factory(hostRequire) 取真实插件定义，
 *    后续用 plugin.apply(ctx) 挂载客户端凭据桥。
 */
function loadClientWithPlugin(opts = {}) {
  const code = fs.readFileSync(CLIENT_SRC, 'utf8');
  const store = new Map();
  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
  const registered = [];
  const warnings = [];
  const sandbox = {
    console: {
      log() {},
      warn(...args) { warnings.push(args.map(String).join(' ')); },
      error() {}
    },
    localStorage,
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    process: { env: {} },
    fetch: async () => ({ ok: false }),
    window: {
      __ModuleLoader__: {
        load(def) { registered.push(def); }
      }
    },
    module: { exports: {} }
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'src/client.js' });

  assert.equal(registered.length, 1, 'client.js 必须向 ModuleLoader 登记 1 个插件定义');
  assert.equal(typeof registered[0].factory, 'function', '插件定义必须含 factory');

  const hostRequire = opts.hostRequire || makeHostRequire({
    seedValues: { react: realRequire('react') }
  });
  const plugin = registered[0].factory(hostRequire);
  const bridge = sandbox.module.exports?.WineTokenCredentialBridge;
  assert.equal(typeof bridge?.saveKey, 'function', '客户端必须导出凭据桥供回归断言');
  assert.equal(typeof bridge?.clearKey, 'function', '客户端必须导出 clearKey');

  return { plugin, bridge, sandbox, localStorage, warnings, store };
}

/**
 * 按真机客户端服务表建模的 ctx：
 *  - get() 存在，但除了已知服务外一律 undefined（configEditor 不在客户端服务表）；
 *  - remote.credentials 由用例决定是否提供；
 *  - slots/layout 为 apply 注册界面所需的最小实现。
 */
function makeClientCtx(credentials, getCalls = []) {
  const slotRegistrations = [];
  return {
    get(name) {
      getCalls.push(name);
      return undefined;
    },
    slots: {
      register(meta, Component) {
        slotRegistrations.push({ meta, Component });
        return () => {};
      },
      inject(_slotName, fn) {
        if (typeof fn !== 'function') return;
        const res = fn();
        if (res && typeof res.next === 'function') {
          while (!res.next().done) {}
        }
      }
    },
    layout: { selectPanel() {} },
    remote: { credentials: credentials === undefined ? null : credentials },
    __slotRegistrations: slotRegistrations
  };
}

function applyPlugin(plugin, ctx) {
  plugin.apply(ctx);
}

test('T1 真实 apply：credentials 在 → setApiKey 写 refs，saveKey 返回 hostReceived=true', async () => {
  const setCalls = [];
  const credentials = {
    set: async (ref, value) => { setCalls.push([ref, value]); },
    unset: async () => {}
  };
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  const ctx = makeClientCtx(credentials, getCalls);
  applyPlugin(plugin, ctx);

  assert.deepEqual(getCalls, [], 'apply 不得再探测 ctx.get(configEditor)');
  const providerBridge = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(providerBridge, 'apply 必须挂载 __winetoken_provider_config_bridge');
  assert.equal(typeof providerBridge.setApiKey, 'function');
  assert.equal(typeof providerBridge.clearApiKey, 'function');

  const r = await providerBridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.deepEqual(setCalls[0], ['WINETOKEN_API_KEY', KEY_SAMPLE], '必须写 WINETOKEN_API_KEY ref');

  const saveRes = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saveRes.success, true);
  assert.equal(saveRes.hostReceived, true);
  assert.equal(saveRes.hostKeyStillOld, false);
  assert.equal(saveRes.channel, 'credentials');
  assert.ok(setCalls.length >= 2, 'saveKey 必须经 credentials 通道写入');
  assert.deepEqual(setCalls[setCalls.length - 1], ['WINETOKEN_API_KEY', KEY_SAMPLE]);
  assert.equal(sandbox.localStorage.getItem('WINETOKEN_API_KEY'), KEY_SAMPLE);
});

test('T2 真实 apply：apply 时 credentials 缺失、调用时补上 → 动态解析仍能写入（不缓存死服务对象）', async () => {
  const setCalls = [];
  const credentials = {
    set: async (ref, value) => { setCalls.push([ref, value]); },
    unset: async () => {}
  };
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const ctx = makeClientCtx(null);
  applyPlugin(plugin, ctx);

  assert.equal(sandbox.window.__winetoken_remote_credentials, null, '旧通道在 apply 时确实为空');
  ctx.remote.credentials = credentials;

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.deepEqual(setCalls[0], ['WINETOKEN_API_KEY', KEY_SAMPLE]);

  const saveRes = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saveRes.success, true);
  assert.equal(saveRes.hostReceived, true);
  assert.equal(saveRes.channel, 'credentials');
});

test('T3 真实 apply：credentials 不在 → local-only + hostKeyStillOld=true + 两行补救文案', async () => {
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const ctx = makeClientCtx(null);
  applyPlugin(plugin, ctx);

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-remote-credentials');

  const saveRes = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saveRes.success, false);
  assert.equal(saveRes.status, 'local-only');
  assert.equal(saveRes.localSaved, true);
  assert.equal(saveRes.hostReceived, false);
  assert.equal(saveRes.hostKeyStillOld, true);
  assert.equal(saveRes.reason, 'no-remote-credentials');
  const lines = saveRes.warning.split('\n');
  assert.equal(lines.length, 2, 'warning 必须是两行：现状 + 补救');
  assert.match(lines[0], /宿主仍在用旧密钥/);
  assert.match(lines[0], /对话不会切换/);
  assert.match(lines[1], /重启客户端|宿主设置页/);
  assert.equal(sandbox.localStorage.getItem('WINETOKEN_API_KEY'), KEY_SAMPLE);
});

test('T4 真实 apply：credentials.set 抛错 → credentials-threw（带 message 摘要），不得假成功', async () => {
  const credentials = {
    set: async () => { throw new Error('mock credentials write failed'); },
    unset: async () => {}
  };
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const ctx = makeClientCtx(credentials);
  applyPlugin(plugin, ctx);

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'credentials-threw');
  assert.match(r.message, /mock credentials write failed/);

  const saveRes = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saveRes.success, false);
  assert.equal(saveRes.hostKeyStillOld, true);
  assert.equal(saveRes.reason, 'credentials-threw');
  assert.match(saveRes.reasonMessage, /mock credentials write failed/);
  assert.equal(saveRes.warning.split('\n').length, 2);
});

test('T4b 真实 apply：credentials 对象在但缺 set/unset 方法 → no-entry', async () => {
  const credentials = {};
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const ctx = makeClientCtx(credentials);
  applyPlugin(plugin, ctx);

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-entry');

  const saveRes = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saveRes.success, false);
  assert.equal(saveRes.hostKeyStillOld, true);
  assert.equal(saveRes.reason, 'no-entry');
});

test('T5 真实 apply：clearKey 走 credentials.unset，成功后 hostKeyStillThere=false', async () => {
  const unsetCalls = [];
  const credentials = {
    set: async () => {},
    unset: async (ref) => { unsetCalls.push(ref); }
  };
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const ctx = makeClientCtx(credentials);
  applyPlugin(plugin, ctx);

  const r = await sandbox.window.__winetoken_provider_config_bridge.clearApiKey();
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');

  const clearRes = await bridge.clearKey();
  assert.equal(clearRes.success, true);
  assert.equal(clearRes.hostCleared, true);
  assert.equal(clearRes.hostKeyStillThere, false);
  assert.equal(clearRes.warning, '');
  assert.ok(unsetCalls.length >= 2, 'clearApiKey 与 clearKey 都必须 unset WINETOKEN_API_KEY');
  assert.ok(unsetCalls.every(ref => ref === 'WINETOKEN_API_KEY'));
});

test('T6 真实 apply：clearKey 时 unset 抛错 → 返回 warning，UI 有提示字段', async () => {
  const credentials = {
    set: async () => {},
    unset: async () => { throw new Error('mock unset failed'); }
  };
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const ctx = makeClientCtx(credentials);
  applyPlugin(plugin, ctx);

  const clearRes = await bridge.clearKey();
  assert.equal(clearRes.success, true);
  assert.equal(clearRes.hostCleared, false);
  assert.equal(clearRes.hostKeyStillThere, true);
  assert.equal(clearRes.reason, 'credentials-threw');
  assert.match(clearRes.reasonMessage, /mock unset failed/);
  assert.match(clearRes.warning, /宿主仍保留旧密钥/);
  assert.match(clearRes.warning, /宿主设置页/);
});

test('T7 UI 接线：保存失败按 hostKeyStillOld 渲染两行、清除失败按 hostKeyStillThere 出声', () => {
  const source = fs.readFileSync(CLIENT_SRC, 'utf8');
  assert.match(source, /saveRes\.hostKeyStillOld/, '保存分支必须按 hostKeyStillOld 渲染');
  assert.match(source, /clearRes\.hostKeyStillThere/, '清除分支必须按 hostKeyStillThere 渲染');
  assert.match(source, /setStatusTip\(clearRes\.warning/, '清除失败必须把 warning 交给 UI');
  assert.match(source, /whiteSpace: 'pre-line'/, 'statusTip 必须支持两行换行渲染');
});

test('T8 dist 产物：包含 v2.5.35 凭据桥枚举与两行文案，且不再出现客户端 configEditor 探测', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) {
    t.skip(`dist/client.js 不存在（${DIST_CLIENT}）；先跑 npm run build:client`);
    return;
  }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  // esbuild 默认把非 ASCII 字符串转义为 \uXXXX，产物检查需同时接受字面量与转义形态。
  const unicodeEscape = (s) => s.split('').map((ch) => {
    const cp = ch.charCodeAt(0);
    return cp > 127 ? '\\u' + cp.toString(16).toUpperCase().padStart(4, '0') : ch;
  }).join('');
  const contains = (token) => code.includes(token) || code.includes(unicodeEscape(token));
  for (const token of [
    'no-remote-credentials',
    'credentials-threw',
    'hostKeyStillOld',
    'hostKeyStillThere',
    '宿主仍在用旧密钥',
    '宿主仍保留旧密钥'
  ]) {
    assert.ok(contains(token), `产物必须包含 ${token}`);
  }
  assert.ok(!code.includes("ctx.get('configEditor')"), '客户端产物不得再探测 ctx.get(configEditor)');
  assert.ok(!contains('宿主 configEditor 不可用'), '旧的可疑 reason 文案不得残留');
});
