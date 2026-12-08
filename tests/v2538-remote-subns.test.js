// -*- coding: utf-8 -*-
/**
 * v2.5.38 回归：补 remote.settings / remote.credentials 运行时 inject。
 *  - T1：两树 package.json 版本 2.5.38，包名层 inject 仍为 conversation + api-remotes（不动）；
 *  - T2：真实 apply 路径导出的 plugin.inject 严格等于
 *        ['slots','layout','remote','remote.settings','remote.credentials']；
 *  - T3：按真实宿主建模的 ctx 桩——ctx 上只挂 inject 数组里声明过的服务。
 *        v2.5.40：readHostKey 主状态来自 creds；旧声明（无 remote.credentials）→ no-credentials；
 *        新声明（有 remote.credentials）→ diagnose 三项 true、creds 读到明文 key（status ok），
 *        不依赖 settings.describe（settings 挂起的变体放新文件 T6）。
 *
 * 纪律：只用合成假 key（sk-v2538-fake-*），不写真密钥；ctx 桩按 inject 声明建模，
 *       未声明的服务绝不出现在 ctx 上（对齐宿主 remoteServiceKey + createNamespace 语义）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeHostRequire } = require('./helpers/host-require-stub.cjs');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.resolve(ROOT, '..', 'dsh-winetoken-public');
const CLIENT_SRC = path.join(ROOT, 'src', 'client.js');
const KEY = 'sk-v2538-fake-plaintext-key-abcdef';
const NEW_INJECT = ['slots', 'layout', 'remote', 'remote.settings', 'remote.credentials'];
const OLD_INJECT = ['slots', 'layout', 'remote'];
const realRequire = require;

// ---------------------------------------------------------------------------
// 客户端加载：与 v2537 同构（忠实 makeHostRequire，禁止万能 require）
// ---------------------------------------------------------------------------

function loadClientWithPlugin() {
  const code = fs.readFileSync(CLIENT_SRC, 'utf8');
  const store = new Map();
  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
  const definitions = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    localStorage,
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    process: { env: {} },
    fetch: async () => ({ ok: false }),
    window: {
      __ModuleLoader__: { load(def) { definitions.push(def); } }
    },
    module: { exports: {} }
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'src/client.js' });

  assert.equal(definitions.length, 1, 'client.js 必须向 ModuleLoader 登记 1 个插件定义');
  const hostRequire = makeHostRequire({ seedValues: { react: realRequire('react') } });
  const plugin = definitions[0].factory(hostRequire);
  return { plugin, sandbox };
}

// ---------------------------------------------------------------------------
// 按真实宿主建模的 ctx 桩
//   规则：只挂 inject 数组里声明过的服务；remote.<ns> 是逐个注册的子命名空间，
//         只声明 'remote' 只拿到挂载器，ctx.remote.settings 仍为 undefined。
// ---------------------------------------------------------------------------

function makeHostModeledCtx(injectArray, opts = {}) {
  const injected = new Set(Array.from(injectArray || []));
  const registered = [];
  const ctx = { get() { return undefined; } }; // configEditor 恒 undefined

  if (injected.has('slots')) {
    ctx.slots = {
      register(meta) { registered.push(meta); return () => {}; },
      inject(_name, fn) {
        if (typeof fn !== 'function') return;
        const res = fn();
        if (res && typeof res.next === 'function') {
          let guard = 0;
          while (!res.next().done && guard++ < 100) {}
        }
      }
    };
  }
  if (injected.has('layout')) ctx.layout = { selectPanel() {} };

  if (injected.has('remote')) {
    const remote = {};
    // 子服务只在 inject 单独列出时才被实例化进本插件 ctx。
    if (injected.has('remote.settings') && opts.settings) remote.settings = opts.settings;
    if (injected.has('remote.credentials') && opts.credentials) remote.credentials = opts.credentials;
    ctx.remote = remote;
  }
  return { ctx, registered };
}

// v2.5.39：真机 describe() 信封 {ok,value:{namespaces:[...]}}；llm-pi-ai 放在 namespaces[2]，
// 前后放 ns 不同的干扰项，证明是按 ns 命中而非按位置命中。
function describeEnvelope(revision, state) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const item = {
    ns: 'llm-pi-ai',
    autoGenerate: false,
    schema: {},
    value: snapshot,
    base: JSON.parse(JSON.stringify(snapshot)),
    user: JSON.parse(JSON.stringify(snapshot)),
    applies: [],
    secrets: [],
    revision
  };
  const namespaces = [];
  for (let i = 0; i < 23; i++) {
    namespaces.push({ ns: `noise-ns-${i}`, revision: 1, value: { providers: {} } });
  }
  namespaces[2] = item;
  return { ok: true, value: { writable: true, hasDocument: true, namespaces } };
}

// 明文 provider 的 settings 桩：describe() 按真机信封给出 winetoken provider，可读到明文 key。
function makePlaintextSettings(apiKey) {
  const state = { providers: { winetoken: { apiKey } } };
  const stub = {
    describeCalls: 0,
    async describe() {
      stub.describeCalls++;
      return describeEnvelope(1, state);
    },
    async mutate() { return { ok: false, error: new Error('read-only stub') }; }
  };
  return stub;
}

function makeCredentialsStub(initialKey) {
  const stub = {
    calls: { set: [], describe: [] },
    async set(ref, value) { stub.calls.set.push([ref, value]); },
    async unset() {},
    async delete() {},
    async get(ref) { return initialKey == null ? { ok: false } : { ok: true, value: initialKey }; },
    async describe(refs) {
      stub.calls.describe.push(refs);
      return { ok: true, value: [{ ref: refs[0], value: initialKey }] };
    }
  };
  return stub;
}

// 对同一份真实 apply 实现，只替换 inject 数组跑一遍，模拟旧/新声明差异。
async function runWithInject(injectArray, opts = {}) {
  const { plugin, sandbox } = loadClientWithPlugin();
  const modeled = { inject: injectArray, apply: plugin.apply };
  const settings = opts.settings || makePlaintextSettings(KEY);
  const credentials = opts.credentials || makeCredentialsStub(KEY);
  const { ctx } = makeHostModeledCtx(modeled.inject, { settings, credentials });
  modeled.apply(ctx);
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb && typeof pb.diagnose === 'function' && typeof pb.readHostKey === 'function',
    '桥必须挂载且带 diagnose/readHostKey');
  return { pb, settings, credentials };
}

// ---------------------------------------------------------------------------
// T1–T3
// ---------------------------------------------------------------------------

test('T1 双树 package.json 版本 2.5.40，包名层 inject 仍为 conversation + api-remotes', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.40', `${root}: 版本必须是 2.5.40`);
    const inject = pkg.dsh && pkg.dsh.client && pkg.dsh.client.inject;
    assert.deepStrictEqual(
      Array.from(inject),
      ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-api-remotes'],
      `${root}: 包名层 inject 不动，仍恰好为 conversation + api-remotes`
    );
  }
});

test('T2 真实 apply 路径的 plugin.inject 严格等于 [slots, layout, remote, remote.settings, remote.credentials]', () => {
  const { plugin } = loadClientWithPlugin();
  assert.deepStrictEqual(Array.from(plugin.inject), NEW_INJECT);
  assert.equal(typeof plugin.apply, 'function');
});

test('T3 宿主建模桩：缺 credentials 声明 → no-credentials；补声明后 creds 读到明文 key', async () => {
  // 旧声明：有 remote + remote.settings，但没有 remote.credentials → no-credentials
  const oldRun = await runWithInject(
    ['slots', 'layout', 'remote', 'remote.settings'],
    { credentials: makeCredentialsStub(KEY) }
  );
  const oldDiag = oldRun.pb.diagnose();
  assert.equal(oldDiag.remote, true, '旧声明下 ctx.remote 存在');
  assert.equal(oldDiag.settings, true, 'settings 子服务在');
  assert.equal(oldDiag.credentials, false, '核心：旧声明下没有 credentials 子服务');
  assert.equal((await oldRun.pb.readHostKey()).status, 'no-credentials');

  // 新声明：三项 true，creds 给 key → status ok，且不依赖 settings.describe
  const newRun = await runWithInject(NEW_INJECT);
  const diag = newRun.pb.diagnose();
  assert.equal(diag.bridge, true);
  assert.equal(diag.remote, true);
  assert.equal(diag.settings, true);
  assert.equal(diag.settingsMutate, true);
  assert.equal(diag.credentials, true);
  const read = await newRun.pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.found, true);
  assert.equal(read.apiKey, KEY);
  assert.equal(newRun.credentials.calls.describe.length, 0, 'creds.describe 适配器未被调用（get 可用）');
});
