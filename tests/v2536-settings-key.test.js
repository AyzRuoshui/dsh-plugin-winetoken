// -*- coding: utf-8 -*-
/**
 * v2.5.36 方案 A 回归：saveKey/clearKey 只走 ctx.remote.settings，
 * 宿主侧 sync/patch/credentials 三处不再冲掉鉴权字段，并把字面 key 镜像进 credentials。
 *
 * 纪律：
 *  - 客户端用例从真实 plugin.apply(ctx) 走通；ctx.get 存在但 configEditor 恒 undefined，
 *    remote.settings 按文档形状返回 { ok, value: { revision, value } }；
 *  - remote.credentials 故意提供可计数桩，断言 save/clear 期间零调用（旧通道已删）；
 *  - 宿主 require 用 tests/helpers/host-require-stub.cjs 的 makeHostRequire，禁止万能 require；
 *  - 宿主文件（~/.dsh）在 USERPROFILE 隔离的临时目录里，绝不碰真实凭据；
 *  - 只用合成假 key，任何真实密钥不得进入本文件。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const https = require('node:https');
const { EventEmitter } = require('node:events');

// 必须在 require credentials.js / sync.js 之前改指向，两个模块的路径常量在加载时固化。
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2536-home-'));
process.env.USERPROFILE = TMP_HOME;
delete process.env.WINETOKEN_API_KEY;
delete process.env.ZHAIZHU_API_KEY;

const credModule = require('../src/credentials.js');
const sync = require('../src/sync.js');
const {
  getBaselineModels,
  serializeProviderYaml,
  inspectPatchState,
  mergeProviderIntoPatchContent
} = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');
const { makeHostRequire } = require('./helpers/host-require-stub.cjs');

const CLIENT_SRC = path.resolve(__dirname, '..', 'src', 'client.js');
const DIST_CLIENT = path.resolve(__dirname, '..', 'dist', 'client.js');
const PATCH_FILE = path.join(TMP_HOME, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
const KEY_SAMPLE = 'sk-v2536-fake-key-123456';
const KEY_OLD = 'sk-v2536-old-key-987654';
const FOUR_TIERS = { low: 'low', medium: 'medium', high: 'high', max: 'max' };
const realRequire = require;

function applyOps(root, ops) {
  for (const op of ops) {
    let cur = root;
    for (let i = 0; i < op.path.length - 1; i++) {
      if (!cur[op.path[i]]) cur[op.path[i]] = {};
      cur = cur[op.path[i]];
    }
    const last = op.path[op.path.length - 1];
    if (op.op === 'set') cur[last] = op.value;
    else delete cur[last];
  }
}

// v2.5.39：真机 describe() 信封 {ok,value:{namespaces:[...]}}；llm-pi-ai 放在 namespaces[2]，
// 前后放 ns 不同的干扰项，证明是按 ns 命中而非按位置命中。
function describeEnvelope(revision, state, itemOverride) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const item = itemOverride || {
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

// ---------------------------------------------------------------------------
// 客户端 ctx 桩（真机服务表形状）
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
      __ModuleLoader__: { load(def) { registered.push(def); } }
    },
    module: { exports: {} }
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'src/client.js' });

  assert.equal(registered.length, 1, 'client.js 必须向 ModuleLoader 登记 1 个插件定义');
  const hostRequire = makeHostRequire({ seedValues: { react: realRequire('react') } });
  const plugin = registered[0].factory(hostRequire);
  const bridge = sandbox.module.exports && sandbox.module.exports.WineTokenCredentialBridge;
  assert.equal(typeof (bridge && bridge.saveKey), 'function', '必须导出凭据桥');
  assert.equal(typeof (bridge && bridge.clearKey), 'function', '必须导出 clearKey');
  assert.equal(typeof (bridge && bridge.verifyHostKey), 'function', 'v2.5.36 必须导出 verifyHostKey');
  return { plugin, bridge, sandbox, localStorage, warnings, hostRequire };
}

function makeClientCtx(settings, credentials, getCalls = []) {
  return {
    get(name) { getCalls.push(name); return undefined; }, // configEditor 恒 undefined
    slots: {
      register() { return () => {}; },
      inject(_name, fn) {
        if (typeof fn !== 'function') return;
        const res = fn();
        if (res && typeof res.next === 'function') {
          while (!res.next().done) {}
        }
      }
    },
    layout: { selectPanel() {} },
    remote: { settings, credentials }
  };
}

function makeSettings(initialProvider, opts = {}) {
  let revision = 1;
  let state = { providers: { winetoken: { ...(initialProvider || {}) } } };
  const mutateCalls = [];
  const describeCalls = [];
  const settings = {
    async describe() {
      describeCalls.push(revision);
      if (opts.describeThrows) throw new Error('describe exploded');
      return describeEnvelope(revision, state);
    },
    async mutate(ns, ops, baseRev) {
      mutateCalls.push({ ns, ops: JSON.parse(JSON.stringify(ops)), baseRev });
      if (opts.mutateHook) {
        const forced = await opts.mutateHook(mutateCalls.length, { ns, ops, baseRev, state, revision });
        if (forced) return forced;
      }
      if (opts.conflictOnce && mutateCalls.length === 1) {
        revision++; // 模拟并发写入导致 revision 前进，触发一次重试
        return { ok: false, error: { code: 'revision-conflict' } };
      }
      if (opts.reject) return { ok: false, error: new Error('schema rejected') };
      if (opts.throwOnOp && ops.length) throw new Error('settings write exploded');
      if (typeof baseRev === 'number' && baseRev !== revision) {
        return { ok: false, error: { code: 'revision-conflict' } };
      }
      applyOps(state, ops);
      revision++;
      const resultState = JSON.parse(JSON.stringify(state));
      if (opts.readbackOverride) {
        resultState.providers.winetoken = opts.readbackOverride(resultState.providers.winetoken, ops);
      }
      return { ok: true, value: { revision, value: resultState } };
    }
  };
  return { settings, mutateCalls, describeCalls, getState: () => state };
}

function makeCredentialsStub() {
  return {
    setCalls: [],
    unsetCalls: [],
    async set(ref, value) { this.setCalls.push([ref, value]); },
    async unset(ref) { this.unsetCalls.push(ref); }
  };
}

function assertNoOldChannel(credentials, getCalls) {
  assert.deepEqual(credentials.setCalls, [], 'save/clear 绝不能调用 remote.credentials.set');
  assert.deepEqual(credentials.unsetCalls, [], 'save/clear 绝不能调用 remote.credentials.unset');
  assert.deepEqual(getCalls, [], 'apply 不得再探测 ctx.get(configEditor)');
}

function TwoLineWarning(warning) {
  assert.equal(String(warning).split('\n').length, 2, 'warning 必须是两行：现状 + 补救');
}

// ---------------------------------------------------------------------------
// T1–T13：客户端保存/清除/校验/产物
// ---------------------------------------------------------------------------

test('T1 保存成功：ops 含 set apiKey + unset apiKeyEnv，回读一致 → hostReceived=true', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));

  const providerBridge = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(providerBridge, 'apply 必须挂载 settings 桥');
  const r = await providerBridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(r.channel, 'settings');
  const call = mutateCalls[0];
  assert.equal(call.ns, 'llm-pi-ai');
  assert.deepEqual(call.ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY_SAMPLE },
    { op: 'unset', path: ['providers', 'winetoken', 'apiKeyEnv'] }
  ]);

  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
  assert.equal(saved.hostKeyStillOld, false);
  assert.equal(saved.channel, 'settings');
  assert.equal(sandbox.localStorage.getItem('WINETOKEN_API_KEY'), KEY_SAMPLE);
  assertNoOldChannel(credentials, getCalls);
});

test('T2 无 settings：local-only + hostKeyStillOld=true + 两行文案，不报成功', async () => {
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(null, credentials, getCalls));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  // v2.5.37：no-remote-settings 已拆成 no-remote-namespace / no-settings；
  // 本用例 ctx.remote 存在但 settings=null，属「宿主无数据/形状不兼容」= no-settings。
  assert.equal(r.reason, 'no-settings');

  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.status, 'local-only');
  assert.equal(saved.hostReceived, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'no-settings');
  assert.match(saved.warning, /宿主仍在用旧密钥/);
  assert.match(saved.warning, /对话不会切换/);
  TwoLineWarning(saved.warning);
  assertNoOldChannel(credentials, getCalls);
});

test('T3 settings 拒绝：settings-rejected 带 message 摘要，不报成功', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { reject: true });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'settings-rejected');
  assert.match(r.message, /schema rejected/);

  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'settings-rejected');
  assert.match(saved.reasonMessage, /schema rejected/);
});

test('T4 mutate 抛错：settings-threw，不报成功', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { throwOnOp: true });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, makeCredentialsStub()));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'settings-threw');
  assert.match(r.message, /settings write exploded/);

  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'settings-threw');
});

test('T5 revision 冲突：只重试一次，用新 revision 成功后 hostReceived=true', async () => {
  const { settings, mutateCalls } = makeSettings(
    { apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' },
    { conflictOnce: true }
  );
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, makeCredentialsStub()));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true, '冲突重试后最终成功');
  assert.equal(mutateCalls.length, 2, '只重试一次');
  assert.equal(mutateCalls[0].baseRev, 1);
  assert.equal(mutateCalls[1].baseRev, 2, '重试必须用刷新后的 revision');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
});

test('T6 回读不一致：mutate ok 但回读仍是旧 key → readback-mismatch，绝不 success', async () => {
  const { settings } = makeSettings(
    { apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' },
    { readbackOverride: (p) => ({ ...p, apiKey: KEY_OLD }) }
  );
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, makeCredentialsStub()));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'readback-mismatch');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'readback-mismatch');
});

test('T7 回读仍带 apiKeyEnv → readback-env-still-present，不报成功', async () => {
  const { settings } = makeSettings(
    { apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' },
    { readbackOverride: (p) => ({ ...p, apiKeyEnv: 'WINETOKEN_API_KEY' }) }
  );
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, makeCredentialsStub()));
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.reason, 'readback-env-still-present');
});

test('T8 脱敏回读：unverified + warning，不报成功', async () => {
  const { settings } = makeSettings(
    { apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' },
    { readbackOverride: () => ({ apiKey: '***', apiKeyEnv: undefined }) }
  );
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, makeCredentialsStub()));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.status, 'unverified');
  assert.equal(r.reason, 'readback-redacted');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.status, 'unverified');
  assert.equal(saved.hostReceived, false);
  assert.match(saved.warning, /回读被脱敏/);
  assert.match(saved.warning, /宿主设置页/);
  TwoLineWarning(saved.warning);
});

test('T9 清除成功：ops 为 set apiKey="" + unset apiKeyEnv，回读无 key → hostCleared=true', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.clearApiKey();
  assert.equal(r.ok, true);
  assert.deepEqual(mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
    { op: 'unset', path: ['providers', 'winetoken', 'apiKeyEnv'] }
  ]);
  const cleared = await bridge.clearKey();
  assert.equal(cleared.success, true);
  assert.equal(cleared.hostCleared, true);
  assert.equal(cleared.hostKeyStillThere, false);
  assert.equal(cleared.warning, '');
  assertNoOldChannel(credentials, []);
});

test('T10 清除失败：mutate 抛错 → hostKeyStillThere=true + warning', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { throwOnOp: true });
  const { plugin, bridge } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, makeCredentialsStub()));

  const cleared = await bridge.clearKey();
  assert.equal(cleared.success, true, '本地已清仍算 success:true');
  assert.equal(cleared.hostCleared, false);
  assert.equal(cleared.hostKeyStillThere, true);
  assert.equal(cleared.reason, 'settings-threw');
  assert.match(cleared.warning, /宿主仍保留旧密钥/);
});

test('T11 旧通道零调用：apply 时 remote.credentials 在也不许被 save/clear 使用', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));
  assert.ok(sandbox.window.__winetoken_remote_credentials, '入口切换通道在 apply 时仍挂载');

  await bridge.saveKey(KEY_SAMPLE);
  await bridge.clearKey();
  assertNoOldChannel(credentials, getCalls);
  assert.equal(credentials.setCalls.length + credentials.unsetCalls.length, 0);
});

test('T12 面板校验：verifyHostKey 不一致 → mismatch；一致 → ok；脱敏 → skipped', async () => {
  // 不一致
  const a = makeSettings({ apiKey: KEY_OLD });
  const ca = makeCredentialsStub();
  const A = loadClientWithPlugin();
  A.plugin.apply(makeClientCtx(a.settings, ca));
  A.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  const v1 = await A.bridge.verifyHostKey();
  assert.equal(v1.status, 'mismatch');
  assert.ok(v1.localKey && v1.hostKey, '只返回脱敏后的两端 key');

  // 一致
  const b = makeSettings({ apiKey: KEY_SAMPLE });
  const B = loadClientWithPlugin();
  B.plugin.apply(makeClientCtx(b.settings, makeCredentialsStub()));
  B.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await B.bridge.verifyHostKey()).status, 'ok');

  // 脱敏：跳过，不误报 mismatch
  const c = makeSettings({ apiKey: '***' });
  const C = loadClientWithPlugin();
  C.plugin.apply(makeClientCtx(c.settings, makeCredentialsStub()));
  C.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await C.bridge.verifyHostKey()).status, 'skipped');
});

test('T13 dist 产物：含 settings 桥与两行文案，无客户端 configEditor 探测', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) {
    t.skip('dist/client.js 不存在；先跑 npm run build:client');
    return;
  }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  const unicodeEscape = (s) => s.split('').map((ch) => {
    const cp = ch.charCodeAt(0);
    return cp > 127 ? '\\u' + cp.toString(16).toUpperCase().padStart(4, '0') : ch;
  }).join('');
  const contains = (token) => code.includes(token) || code.includes(unicodeEscape(token));
  for (const token of [
    'no-remote-namespace', 'no-settings', 'diagnose', 'settings-rejected', 'settings-threw',
    'readback-mismatch', 'readback-env-still-present', 'readback-redacted',
    'hostKeyStillOld', 'hostKeyStillThere', 'verifyHostKey',
    '宿主仍在用旧密钥', '宿主仍保留旧密钥', '回读被脱敏'
  ]) {
    assert.ok(contains(token), `产物必须包含 ${token}`);
  }
  assert.ok(!code.includes("ctx.get('configEditor')"), '客户端产物不得探测 configEditor');
  assert.ok(!contains('no-remote-credentials'), '旧通道 reason 不得残留');
});

// ---------------------------------------------------------------------------
// T14–T20：宿主侧防冲掉 + 镜像
// ---------------------------------------------------------------------------

function chatModels() {
  sync.setManifestChatModels([]); // 回落基线 allowlist
  return sync.buildManifestModels([{ id: 'deepseek-v4.1-flash' }]);
}

function makeConfigEditorCtx(edits) {
  const editor = {
    entries: () => [{ options: { id: 'llm-pi-ai' }, fiber: {} }],
    edit: async (_entry, fn) => { edits.push(fn); }
  };
  return { get: (name) => (name === 'configEditor' ? editor : undefined) };
}

function writePatch(providerConfig, tag) {
  fs.mkdirSync(path.dirname(PATCH_FILE), { recursive: true });
  if (fs.existsSync(PATCH_FILE)) fs.unlinkSync(PATCH_FILE);
  const content = mergeProviderIntoPatchContent('', providerConfig);
  fs.writeFileSync(PATCH_FILE, content, 'utf8');
  return content;
}

test('T14 configEditor 保活：已有字面 key 不被覆盖，也不补 apiKeyEnv', async () => {
  const edits = [];
  await sync.applyProviderModelsWithConfigEditor(makeConfigEditorCtx(edits), chatModels(), KEY_OLD);
  assert.equal(edits.length, 1);
  const result = edits[0]({ providers: { winetoken: { apiKey: KEY_SAMPLE, models: [] } } });
  assert.equal(result.providers.winetoken.apiKey, KEY_SAMPLE);
  assert.equal(Object.prototype.hasOwnProperty.call(result.providers.winetoken, 'apiKeyEnv'), false);
  // provider 完全不存在时才兜底 apiKeyEnv
  const fresh = edits[0]({ providers: {} });
  assert.equal(fresh.providers.winetoken.apiKeyEnv, 'WINETOKEN_API_KEY');
});

test('T15 patch 保活：旧 key 不能覆盖字面 key，且二次同步幂等', () => {
  const models = chatModels();
  writePatch({
    id: 'winetoken', displayName: 'WineToken (全平台推理模型)',
    baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE, models
  });
  sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE });
  let text = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(text.includes(`apiKey: "${KEY_SAMPLE}"`), '字面 key 必须保留');
  assert.ok(!text.includes('apiKeyEnv'), '字面态不得补 apiKeyEnv');
  assert.ok(!text.includes(KEY_OLD), '旧 key 绝不能覆盖');
  const before = text;
  sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE });
  assert.equal(fs.readFileSync(PATCH_FILE, 'utf8'), before, '二次同步必须幂等');
});

test('T16 inspect 接受字面 key 与 cleared 态；非法档位仍判不干净', () => {
  const models = [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }];
  const literal = mergeProviderIntoPatchContent('', {
    id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE, models
  });
  const literalState = inspectPatchState(literal);
  assert.equal(literalState.isCleanSingleWineToken, true);
  assert.equal(literalState.hasApiKeyField, true);

  const cleared = mergeProviderIntoPatchContent('', {
    id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', apiKey: '', models
  });
  assert.equal(inspectPatchState(cleared).isCleanSingleWineToken, true, 'cleared 态必须算干净');

  const illegal = mergeProviderIntoPatchContent('', {
    id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE,
    models: [{ ...models[0], reasoningEfforts: { low: 'low', ultra: 'ultra' } }]
  });
  assert.equal(inspectPatchState(illegal).isCleanSingleWineToken, false);
});

test('T17 自愈不复活：字面/cleared 块早退，不写回 apiKeyEnv', () => {
  const models = [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }];
  for (const apiKey of [KEY_SAMPLE, '']) {
    const content = mergeProviderIntoPatchContent('', {
      id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', apiKey, models
    });
    writePatch({ id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', apiKey, models });
    assert.equal(sync.ensureBaselineProviderInPatch({ patchFile: PATCH_FILE }), true);
    assert.equal(fs.readFileSync(PATCH_FILE, 'utf8'), content, 'clean 块必须早退，不被基线覆盖');
    assert.ok(!content.includes('apiKeyEnv'));
  }
});

test('T18 镜像：字面 key 写 credentials，cleared 删除 ref，env 模式不碰文件', () => {
  const models = [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }];
  const base = { id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', models };

  writePatch({ ...base, apiKey: KEY_SAMPLE });
  const m1 = sync.syncProviderKeyToCredentials(null);
  assert.equal(m1.mode, 'literal');
  assert.equal(m1.changed, true);
  assert.equal(credModule.readCredentialsRefs().WINETOKEN_API_KEY, KEY_SAMPLE);

  writePatch({ ...base, apiKey: '' });
  const m2 = sync.syncProviderKeyToCredentials(null);
  assert.equal(m2.mode, 'cleared');
  assert.equal(m2.changed, true);
  assert.equal(credModule.readCredentialsRefs().WINETOKEN_API_KEY, undefined);

  writePatch({ ...base, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const m3 = sync.syncProviderKeyToCredentials(null);
  assert.equal(m3.mode, 'env');
  assert.equal(m3.changed, false);
});

test('T19 旧 key 不覆盖：syncWithHarness 带旧 key 也不改 patch 里的字面新 key', () => {
  const models = chatModels();
  writePatch({
    id: 'winetoken', displayName: 'WineToken (全平台推理模型)',
    baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE, models
  });
  sync.syncWithHarness(models, { apiKey: KEY_OLD });
  const text = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(text.includes(`apiKey: "${KEY_SAMPLE}"`));
  assert.ok(!text.includes(KEY_OLD));
});

test('T20 runSync 不覆盖：loadConfig 解析出旧 key，但 provider 字面新 key 保持', async () => {
  const models = chatModels();
  writePatch({
    id: 'winetoken', displayName: 'WineToken (全平台推理模型)',
    baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE, models
  });
  const originalEnv = process.env.WINETOKEN_API_KEY;
  const originalGet = https.get;
  // 先放一把「镜像专用」ref，避免 resolveApiKey 的 autoAlias 自动双写把 KEY_OLD 塞进来；
  // 这样最终值是 KEY_MIRROR 才能证明 runSync 确实没有用旧 key 覆盖镜像。
  const KEY_MIRROR = 'sk-v2536-mirror-key-111111';
  credModule.saveCredentialsRef('WINETOKEN_API_KEY', KEY_MIRROR);
  process.env.WINETOKEN_API_KEY = KEY_OLD;
  https.get = (_url, _opts, cb) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    process.nextTick(() => {
      const res = new EventEmitter();
      cb(res);
      res.emit('data', JSON.stringify({ data: [{ id: 'deepseek-v4.1-flash' }] }));
      res.emit('end');
    });
    return req;
  };
  try {
    await sync.runSync({});
    const text = fs.readFileSync(PATCH_FILE, 'utf8');
    assert.ok(text.includes(`apiKey: "${KEY_SAMPLE}"`), 'provider 仍是字面新 key');
    assert.ok(!text.includes(KEY_OLD), '旧 key 不得写进 provider');
    assert.equal(credModule.readCredentialsRefs().WINETOKEN_API_KEY, KEY_MIRROR,
      '字面态下 runSync 不得用旧 key 覆盖 credentials 镜像');
  } finally {
    https.get = originalGet;
    if (originalEnv === undefined) delete process.env.WINETOKEN_API_KEY;
    else process.env.WINETOKEN_API_KEY = originalEnv;
  }
});

// ---------------------------------------------------------------------------
// T21–T22：基线三处四档一致
// ---------------------------------------------------------------------------

test('T21 三处一致：getBaselineModels 与 cordis.patch.yml 的 glm-5.3/kimi-k3 均四档且 deepEqual', () => {
  const models = getBaselineModels();
  const patchText = fs.readFileSync(path.resolve(__dirname, '..', 'cordis.patch.yml'), 'utf8');
  const lines = patchText.split(/\r?\n/);

  // 零依赖读取某个模型块下的 reasoningEfforts（下一个同级 "- id:" 即结束）。
  const effortsFromYaml = (id) => {
    const start = lines.findIndex(l => /^\s+- id:\s*/.test(l) && l.includes(`- id: ${id}`));
    assert.ok(start >= 0, `cordis.patch.yml 必须含 ${id}`);
    const baseIndent = (lines[start].match(/^\s*/) || [''])[0].length;
    const efforts = {};
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const indent = (line.match(/^\s*/) || [''])[0].length;
      if (indent <= baseIndent) break;
      const m = line.trim().match(/^(low|medium|high|max):\s*(\S+)/);
      if (m) efforts[m[1]] = m[2];
    }
    return efforts;
  };

  for (const id of ['glm-5.3', 'kimi-k3']) {
    const baseline = models.find(m => m.id === id);
    assert.ok(baseline, `基线必须含 ${id}`);
    assert.deepEqual(baseline.reasoningEfforts, FOUR_TIERS, `${id} 基线必须为四档`);
    assert.deepEqual(effortsFromYaml(id), FOUR_TIERS, `${id} YAML 必须为四档`);
  }
});

test('T22 parser 一致：parseModelList 的 glm-5.3/kimi-k3 四档且名称/上下文/输出不变', () => {
  const parsed = parseModelList(['glm-5.3', 'kimi-k3'], true);
  assert.equal(parsed.length, 2);
  for (const id of ['glm-5.3', 'kimi-k3']) {
    const m = parsed.find(x => x.id === id);
    assert.ok(m, `必须解析出 ${id}`);
    assert.deepEqual(m.reasoningEfforts, FOUR_TIERS);
    assert.equal(m.name, id, '显示名漂移本单不动');
    assert.equal(m.contextWindow, 1048576);
    assert.equal(m.maxTokens, 131072);
  }
});

test('T23 serializeProviderYaml 条件发射：无 apiKey 时无该行，空串时有空串行', () => {
  const base = { id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1' };
  const absent = serializeProviderYaml(base);
  assert.ok(!absent.includes('apiKey:'), '字段不存在时不得发射 apiKey');
  assert.ok(!absent.includes('apiKeyEnv:'), '字段不存在时不得发射 apiKeyEnv');
  const cleared = serializeProviderYaml({ ...base, apiKey: '' });
  assert.ok(cleared.includes('apiKey: ""'), 'cleared 态发射空串');
  const envOnly = serializeProviderYaml({ ...base, apiKeyEnv: 'WINETOKEN_API_KEY' });
  assert.ok(envOnly.includes('apiKeyEnv: WINETOKEN_API_KEY'));
  assert.ok(!envOnly.includes('apiKey:'));
});
