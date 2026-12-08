// -*- coding: utf-8 -*-
/**
 * v2.5.40 回归：密钥保存改走 remote.credentials 主通道，apiKeyEnv 永久保留。
 *  - 客户端用例从真实 plugin.apply(ctx) 走通；ctx.get 恒 undefined，configEditor 不探测；
 *  - remote.credentials 提供可计数桩（set/get/delete/unset/describe），断言 save/clear 必走 creds；
 *    settings 仅尽力同步，ops 绝不含删除 apiKeyEnv；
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

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2540-v2536-home-'));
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

// v2.5.39：真机 describe() 信封 {ok,value:{namespaces:[...]}}，仍用于 settings 可选同步/附加信息。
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
  assert.equal(typeof (bridge && bridge.verifyHostKey), 'function', '必须导出 verifyHostKey');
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

// v2.5.40：creds 桩——set/get/delete/unset/describe 可计数，回读值可配置。
function makeCredentialsStub(opts = {}) {
  const calls = { set: [], get: [], delete: [], unset: [], describe: [] };
  let stored = opts.initialKey == null ? undefined : opts.initialKey;
  const readback = () => {
    if (opts.readbackMode === 'missing') return undefined;
    if (opts.readbackMode === 'redacted') return '******';
    if (opts.readbackMode === 'mismatch') return (opts.mismatchValue || 'sk-v2536-other-key');
    if (opts.readbackMode === 'throw') throw new Error('credentials read exploded');
    return stored;
  };
  const stub = {
    calls,
    stored: () => stored,
    async set(ref, value) {
      calls.set.push([ref, value]);
      if (opts.setThrows) throw new Error('credentials set exploded');
      stored = value;
    },
    async delete(ref) {
      calls.delete.push(ref);
      if (opts.deleteThrows) throw new Error('credentials delete exploded');
      stored = undefined;
    },
    async unset(ref) {
      calls.unset.push(ref);
      if (opts.unsetThrows) throw new Error('credentials unset exploded');
      stored = undefined;
    }
  };
  if (!opts.noGet) stub.get = async (ref) => {
    calls.get.push(ref);
    const v = readback();
    return (v == null) ? { ok: false } : { ok: true, value: v };
  };
  if (!opts.noDescribe) stub.describe = async (refs) => {
    calls.describe.push(refs);
    return { ok: true, value: [{ ref: refs[0], value: readback() }] };
  };
  return stub;
}

// 通道账目反转：creds.set 必调用 + settings ops 从不出现删除 apiKeyEnv。
function assertCredsChannel(credentials, mutateCalls, getCalls) {
  assert.ok(credentials.calls.set.length >= 1, 'save 必须调用 remote.credentials.set');
  for (const call of mutateCalls) {
    assert.equal(JSON.stringify(call.ops).includes('apiKeyEnv'), false, 'settings ops 绝不能含 apiKeyEnv');
  }
  assert.deepEqual(getCalls, [], 'apply 不得再探测 ctx.get(configEditor)');
}

function TwoLineWarning(warning) {
  assert.equal(String(warning).split('\n').length, 2, 'warning 必须是两行：现状 + 补救');
}

// ---------------------------------------------------------------------------
// T1–T13：客户端保存/清除/校验/产物
// ---------------------------------------------------------------------------

test('T1 保存成功：creds.set 为主通道，settings ops 无 apiKeyEnv → hostReceived=true', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));

  const providerBridge = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(providerBridge, 'apply 必须挂载凭据桥');
  const r = await providerBridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(r.channel, 'credentials');
  assert.deepEqual(credentials.calls.set, [['WINETOKEN_API_KEY', KEY_SAMPLE]]);
  assert.equal(mutateCalls[0].ns, 'llm-pi-ai');
  assert.deepEqual(mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY_SAMPLE }
  ]);

  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
  assert.equal(saved.hostKeyStillOld, false);
  assert.equal(saved.channel, 'credentials');
  assert.equal(sandbox.localStorage.getItem('WINETOKEN_API_KEY'), KEY_SAMPLE);
  assertCredsChannel(credentials, mutateCalls, getCalls);
});

test('T2 无 settings 但 creds 在 → 成功；无 credentials 面 → no-remote-credentials', async () => {
  // A) settings=null、creds 可用：仍成功
  const creds = makeCredentialsStub();
  const A = loadClientWithPlugin();
  A.plugin.apply(makeClientCtx(null, creds));
  const ra = await A.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(ra.ok, true);
  assert.equal(ra.reason, 'ok');
  assert.equal(ra.channel, 'credentials');
  assert.deepEqual(creds.calls.set, [['WINETOKEN_API_KEY', KEY_SAMPLE]]);
  const savedA = await A.bridge.saveKey(KEY_SAMPLE);
  assert.equal(savedA.success, true);
  assert.equal(savedA.hostReceived, true);

  // B) remote 在但 credentials=null：no-remote-credentials（不再 no-settings）
  const B = loadClientWithPlugin();
  const bSettings = makeSettings({ apiKey: KEY_OLD });
  B.plugin.apply(makeClientCtx(bSettings.settings, null));
  const rb = await B.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(rb.ok, false);
  assert.equal(rb.reason, 'no-remote-credentials');
  const savedB = await B.bridge.saveKey(KEY_SAMPLE);
  assert.equal(savedB.success, false);
  assert.equal(savedB.status, 'local-only');
  assert.equal(savedB.reason, 'no-remote-credentials');
  TwoLineWarning(savedB.warning);
  assert.doesNotMatch(savedB.warning, /宿主仍在用旧密钥/);
});

test('T3 settings.mutate 拒绝只是同步失败：creds 成功为准，settingsSync=failed', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { reject: true });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true, 'settings 失败不 gate creds 成功');
  assert.equal(r.channel, 'credentials');
  assert.equal(r.settingsSync, 'failed');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
});

test('T4 settings.mutate 抛错不 gate：creds 成功为准', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { throwOnOp: true });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.settingsSync, 'failed');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
});

test('T5 revision 冲突只发生在可选 settings 同步：creds.set 一次成功', async () => {
  const { settings, mutateCalls } = makeSettings(
    { apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' },
    { conflictOnce: true }
  );
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true, '冲突重试后最终成功');
  assert.equal(credentials.calls.set.length, 1, 'creds.set 只调一次');
  assert.equal(mutateCalls.length, 2, 'settings 同步内部只重试一次');
  assert.equal(mutateCalls[1].baseRev, 2, '重试必须用刷新后的 revision');
  assert.equal(r.settingsSync, 'ok');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
});

test('T6 creds 回读不一致 → readback-mismatch，绝不 success', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD });
  const creds = makeCredentialsStub({ readbackMode: 'mismatch' });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, creds));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'readback-mismatch');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'readback-mismatch');
});

test('T8 creds 回读脱敏 → 成功 + status:redacted，无 unverified', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD });
  const creds = makeCredentialsStub({ readbackMode: 'redacted' });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, creds));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.status, 'redacted');
  assert.equal(r.channel, 'credentials');
  assert.equal(Object.prototype.hasOwnProperty.call(r, 'unverified'), false);
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
  assert.equal(Object.prototype.hasOwnProperty.call(saved, 'unverified'), false);
});

test('T9 清除成功：creds.delete 为主，settings ops 仅 set apiKey:""', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const credentials = makeCredentialsStub({ initialKey: KEY_OLD });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));

  const r = await sandbox.window.__winetoken_provider_config_bridge.clearApiKey();
  assert.equal(r.ok, true);
  assert.equal(credentials.calls.delete.length + credentials.calls.unset.length, 1);
  assert.deepEqual(mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' }
  ]);
  const cleared = await bridge.clearKey();
  assert.equal(cleared.success, true);
  assert.equal(cleared.hostCleared, true);
  assert.equal(cleared.hostKeyStillThere, false);
  assert.equal(cleared.warning, '');
  for (const call of mutateCalls) {
    assert.equal(JSON.stringify(call.ops).includes('apiKeyEnv'), false);
  }
  assert.deepEqual(getCalls, []);
});

test('T10 creds.delete 抛错 → hostKeyStillThere=true + 新文案', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD });
  const creds = makeCredentialsStub({ initialKey: KEY_OLD, deleteThrows: true });
  const { plugin, bridge } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, creds));

  const cleared = await bridge.clearKey();
  assert.equal(cleared.success, true, '本地已清仍算 success:true');
  assert.equal(cleared.hostCleared, false);
  assert.equal(cleared.hostKeyStillThere, true);
  assert.equal(cleared.reason, 'credentials-threw');
  assert.match(cleared.warning, /凭据未确认清除/);
});

test('T11 creds 通道必被调用：save 用 set、clear 用 delete/unset；ops 从不删除 apiKeyEnv', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const credentials = makeCredentialsStub({ initialKey: KEY_OLD });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));
  assert.ok(sandbox.window.__winetoken_remote_credentials, '入口切换通道在 apply 时仍挂载');

  await bridge.saveKey(KEY_SAMPLE);
  await bridge.clearKey();
  assert.equal(credentials.calls.set.length, 1, 'save 必须走 creds.set');
  assert.equal(credentials.calls.delete.length + credentials.calls.unset.length, 1, 'clear 必须走 creds.delete/unset');
  for (const call of mutateCalls) {
    assert.equal(JSON.stringify(call.ops).includes('apiKeyEnv'), false, 'ops 从不出现删除 apiKeyEnv');
  }
  assert.deepEqual(getCalls, []);
});

test('T12 面板校验：creds mismatch → mismatch；一致 → ok；脱敏/缺失/错误 → skipped', async () => {
  // 不一致：creds 里是 KEY_OLD，本地是 KEY_SAMPLE
  const A = loadClientWithPlugin();
  A.plugin.apply(makeClientCtx(makeSettings({ apiKey: KEY_OLD }).settings,
    makeCredentialsStub({ initialKey: KEY_OLD })));
  A.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  const v1 = await A.bridge.verifyHostKey();
  assert.equal(v1.status, 'mismatch');
  assert.ok(v1.localKey && v1.hostKey, '只返回脱敏后的两端 key');

  // 一致
  const B = loadClientWithPlugin();
  B.plugin.apply(makeClientCtx(makeSettings({ apiKey: KEY_SAMPLE }).settings,
    makeCredentialsStub({ initialKey: KEY_SAMPLE })));
  B.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await B.bridge.verifyHostKey()).status, 'ok');

  // 脱敏 / 缺失 / 错误：一律 skipped，不误报 mismatch
  for (const mode of ['redacted', 'missing', 'throw']) {
    const X = loadClientWithPlugin();
    X.plugin.apply(makeClientCtx(makeSettings({ apiKey: KEY_SAMPLE }).settings,
      makeCredentialsStub({ readbackMode: mode })));
    X.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
    assert.equal((await X.bridge.verifyHostKey()).status, 'skipped', mode);
  }
});

test('T13 dist 产物：含 credentials 主通道与新枚举，无旧通道残留', (t) => {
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
    'no-remote-namespace', 'no-remote-credentials', 'credentials-threw', 'readback-mismatch',
    'readback-missing', 'diagnose', 'credentialsMethods', 'hostKeyStillOld', 'hostKeyStillThere',
    'verifyHostKey', 'WINETOKEN_API_KEY', '宿主凭据通道未确认写入', '宿主凭据未确认清除'
  ]) {
    assert.ok(contains(token), `产物必须包含 ${token}`);
  }
  assert.ok(!code.includes("ctx.get('configEditor')"), '客户端产物不得探测 configEditor');
  assert.ok(!contains('readback-env-still-present'), '旧判据不得残留');
  assert.ok(!contains('unverified'), '旧 unverified 分支不得残留');
  assert.ok(!contains('回读被脱敏'), '旧文案不得残留');
  assert.ok(!contains('宿主仍在用旧密钥'), '旧文案不得残留');
  assert.ok(!contains('宿主仍保留旧密钥'), '旧文案不得残留');
  assert.ok(!code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), '产物不得含删除 apiKeyEnv 的 ops');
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
