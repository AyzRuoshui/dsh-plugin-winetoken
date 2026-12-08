// -*- coding: utf-8 -*-
/**
 * v2.5.41 回归：回退「settings 字面 key + Node 镜像」主通道。
 *  - 客户端用例从真实 plugin.apply(ctx) 走通；ctx.get 恒 undefined，configEditor 不探测；
 *  - setApiKey / clearApiKey 的 settings.mutate ops 必含 set apiKey + set apiKeyEnv（同一次提交）；
 *    creds.set / delete / unset 从成功路径结构性移除（零调用）；
 *  - readHostKey 主状态来自 settings/Node 镜像，creds.describe 仅只读展示；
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

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2541-v2536-home-'));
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
const PUBLIC_ROOT = path.resolve(__dirname, '..', '..', 'dsh-winetoken-public');
const PATCH_FILE = path.join(TMP_HOME, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
const ENV = 'WINETOKEN_API_KEY';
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

// 真机 describe() 信封 {ok,value:{namespaces:[...]}}，settings 主通道继续使用。
function describeEnvelope(revision, state, itemOverride) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const item = itemOverride || {
    ns: 'llm-pi-ai', autoGenerate: false, schema: {},
    value: snapshot, base: JSON.parse(JSON.stringify(snapshot)),
    user: JSON.parse(JSON.stringify(snapshot)), applies: [], secrets: [], revision
  };
  const namespaces = [];
  for (let i = 0; i < 23; i++) {
    namespaces.push({ ns: `noise-ns-${i}`, revision: 1, value: { providers: {} } });
  }
  namespaces[2] = item;
  return { ok: true, value: { writable: true, hasDocument: true, namespaces } };
}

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
      log() {}, warn(...args) { warnings.push(args.map(String).join(' ')); }, error() {}
    },
    localStorage,
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    process: { env: {} },
    fetch: async () => ({ ok: false }),
    window: { __ModuleLoader__: { load(def) { registered.push(def); } } },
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

function makeClientCtx(settings, credentials, getCalls = [], noRemote = false) {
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
    remote: noRemote ? undefined : { settings, credentials }
  };
}

function makeSettings(initialProvider, opts = {}) {
  let revision = 1;
  let state = opts.emptyProviders
    ? { providers: {} }
    : { providers: { winetoken: { ...(initialProvider || {}) } } };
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
        revision++;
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

// v2.5.41：creds 桩只用于只读展示断言；describe 返回真机信封形状。
function makeCredentialsStub(opts = {}) {
  const calls = { set: [], get: [], delete: [], unset: [], describe: [] };
  let stored = opts.initialKey == null ? undefined : opts.initialKey;
  const configured = opts.configured == null ? Boolean(stored) : opts.configured;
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
    },
    async get(ref) { calls.get.push(ref); return { ok: configured }; },
    async describe(refs) {
      calls.describe.push(refs);
      if (opts.describeThrows) throw new Error('credentials describe exploded');
      return {
        ok: true,
        value: {
          [ENV]: { configured, source: 'file', writable: true, masked: 'sk-••••••••••••••••' }
        }
      };
    }
  };
  return stub;
}

// 通道账目：settings 两条 set；creds.set/unset/delete 零调用。
function assertSettingsChannel(credentials, mutateCalls, getCalls) {
  assert.ok(mutateCalls.length >= 1, 'settings 主通道必须 mutate');
  for (const call of mutateCalls) {
    assert.ok(JSON.stringify(call.ops).includes('apiKeyEnv'), 'settings ops 必须含 apiKeyEnv');
  }
  assert.equal(credentials.calls.set.length, 0, 'creds.set 零调用');
  assert.equal(credentials.calls.delete.length + credentials.calls.unset.length, 0, 'creds.unset 零调用');
  assert.deepEqual(getCalls, [], 'apply 不得再探测 ctx.get(configEditor)');
}

function TwoLineWarning(warning) {
  assert.equal(String(warning).split('\n').length, 2, 'warning 必须是两行：现状 + 补救');
}

// ---------------------------------------------------------------------------
// T1–T13：客户端保存/清除/校验/产物
// ---------------------------------------------------------------------------

test('T1 保存成功：settings 两条 set 为主通道，creds.set 零调用 → hostReceived=true', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));

  const providerBridge = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(providerBridge, 'apply 必须挂载凭据桥');
  const r = await providerBridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(r.channel, 'settings');
  assert.equal(credentials.calls.set.length, 0, 'creds.set 零调用');
  assert.equal(mutateCalls[0].ns, 'llm-pi-ai');
  assert.deepEqual(mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY_SAMPLE },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);

  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
  assert.equal(saved.hostKeyStillOld, false);
  assert.equal(saved.channel, 'settings');
  assert.equal(sandbox.localStorage.getItem('WINETOKEN_API_KEY'), KEY_SAMPLE);
  assertSettingsChannel(credentials, mutateCalls, getCalls);
});

test('T2 无 settings 但 creds 在 → no-settings；无 remote → no-remote-namespace', async () => {
  // A) settings=null、creds 可用：主通道失败
  const creds = makeCredentialsStub();
  const A = loadClientWithPlugin();
  A.plugin.apply(makeClientCtx(null, creds));
  const ra = await A.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(ra.ok, false);
  assert.equal(ra.reason, 'no-settings');
  const savedA = await A.bridge.saveKey(KEY_SAMPLE);
  assert.equal(savedA.success, false);
  assert.equal(savedA.status, 'local-only');
  assert.equal(savedA.reason, 'no-settings');
  TwoLineWarning(savedA.warning);

  // B) remote 整个不在 → no-remote-namespace
  const B = loadClientWithPlugin();
  B.plugin.apply(makeClientCtx(null, creds, [], true));
  const rb = await B.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(rb.ok, false);
  assert.equal(rb.reason, 'no-remote-namespace');
  const savedB = await B.bridge.saveKey(KEY_SAMPLE);
  assert.equal(savedB.success, false);
  assert.equal(savedB.status, 'local-only');
  assert.equal(savedB.reason, 'no-remote-namespace');
  TwoLineWarning(savedB.warning);
  assert.doesNotMatch(savedB.warning, /宿主仍在用旧密钥/);
});

test('T3 settings.mutate 拒绝 → 主通道失败 settings-rejected，不再 creds 成功为准', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { reject: true });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false, 'settings 是主通道，失败必须 gate');
  assert.equal(r.reason, 'settings-rejected');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.hostReceived, false);
  assert.equal(saved.hostKeyStillOld, true);
});

test('T4 settings.mutate 抛错 → 失败（不吞错），reason 归一为 settings-rejected', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { throwOnOp: true });
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, credentials));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'settings-rejected');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, false);
  assert.equal(saved.reason, 'settings-rejected');
});

test('T5 revision 冲突重试仍发生：两条 op 在每次 mutate 中都齐全，creds 零调用', async () => {
  const { settings, mutateCalls } = makeSettings(
    { apiKey: KEY_OLD, apiKeyEnv: ENV }, { conflictOnce: true }
  );
  const credentials = makeCredentialsStub();
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true, '冲突重试后最终成功');
  assert.equal(mutateCalls.length, 2, 'settings 内部只重试一次');
  assert.equal(mutateCalls[1].baseRev, 2, '重试必须用刷新后的 revision');
  for (const call of mutateCalls) {
    assert.deepEqual(call.ops, [
      { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY_SAMPLE },
      { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
    ]);
  }
  assertSettingsChannel(credentials, mutateCalls, getCalls);
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
});

test('T6 回读视图 apiKey 不一致 → readback-mismatch，saveKey.success:false', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, {
    readbackOverride: (p) => ({ ...p, apiKey: KEY_OLD })
  });
  const creds = makeCredentialsStub();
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

test('T8 settings 字面 key 是明文：creds 脱敏只作只读展示，不 gate 成功', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const creds = makeCredentialsStub({ configured: true });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, creds));

  const r = await sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok', '字面 key 可逐字比对，不因 creds 脱敏降级');
  assert.equal(r.channel, 'settings');
  assert.equal(Object.prototype.hasOwnProperty.call(r, 'unverified'), false);
  const read = await sandbox.window.__winetoken_provider_config_bridge.readHostKey();
  assert.equal(read.status, 'ok', '主状态来自 settings 字面 key');
  assert.equal(read.credential.redacted, true, '脱敏只在 creds 只读展示里');
  const saved = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(saved.success, true);
  assert.equal(Object.prototype.hasOwnProperty.call(saved, 'unverified'), false);
});

test('T9 清除成功：ops = set apiKey:"" + set apiKeyEnv，credsUnset 零调用', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const credentials = makeCredentialsStub({ initialKey: KEY_OLD });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));

  const r = await sandbox.window.__winetoken_provider_config_bridge.clearApiKey();
  assert.equal(r.ok, true);
  assert.equal(credentials.calls.delete.length + credentials.calls.unset.length, 0, 'credsUnset 零调用');
  assert.deepEqual(mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  const cleared = await bridge.clearKey();
  assert.equal(cleared.success, true);
  assert.equal(cleared.hostCleared, true);
  assert.equal(cleared.hostKeyStillThere, false);
  assert.equal(cleared.warning, '');
  assertSettingsChannel(credentials, mutateCalls, getCalls);
});

test('T10 settings 抛错 → hostKeyStillThere=true + 新文案（宿主配置）', async () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD }, { throwOnOp: true });
  const creds = makeCredentialsStub({ initialKey: KEY_OLD });
  const { plugin, bridge } = loadClientWithPlugin();
  plugin.apply(makeClientCtx(settings, creds));

  const cleared = await bridge.clearKey();
  assert.equal(cleared.success, true, '本地已清仍算 success:true');
  assert.equal(cleared.hostCleared, false);
  assert.equal(cleared.hostKeyStillThere, true);
  assert.equal(cleared.reason, 'settings-rejected');
  assert.match(cleared.warning, /宿主配置未确认清除/);
});

test('T11 settings 主通道硬断言：save/clear 的 ops 必含 set apiKeyEnv，creds.set/unset 零调用', async () => {
  const { settings, mutateCalls } = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const credentials = makeCredentialsStub({ initialKey: KEY_OLD });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  const getCalls = [];
  plugin.apply(makeClientCtx(settings, credentials, getCalls));
  assert.ok(sandbox.window.__winetoken_remote_credentials, '入口切换通道在 apply 时仍挂载');

  await bridge.saveKey(KEY_SAMPLE);
  await bridge.clearKey();
  assert.equal(mutateCalls.length, 2);
  for (const call of mutateCalls) {
    assert.deepEqual(call.ops[1], { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV });
  }
  assertSettingsChannel(credentials, mutateCalls, getCalls);
});

test('T12 面板校验：settings 主状态 mismatch → mismatch；一致 → ok；redacted/no-provider/no-settings → skipped', async () => {
  // 不一致：settings 里是 KEY_OLD，本地是 KEY_SAMPLE
  const A = loadClientWithPlugin();
  A.plugin.apply(makeClientCtx(makeSettings({ apiKey: KEY_OLD }).settings, makeCredentialsStub()));
  A.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  const v1 = await A.bridge.verifyHostKey();
  assert.equal(v1.status, 'mismatch');
  assert.ok(v1.localKey && v1.hostKey, '只返回脱敏后的两端 key');

  // 一致
  const B = loadClientWithPlugin();
  B.plugin.apply(makeClientCtx(makeSettings({ apiKey: KEY_SAMPLE }).settings, makeCredentialsStub()));
  B.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await B.bridge.verifyHostKey()).status, 'ok');

  // redacted / missing / no-provider / no-settings：一律 skipped，不误报 mismatch
  const red = loadClientWithPlugin();
  red.plugin.apply(makeClientCtx(makeSettings({ apiKeyEnv: ENV }).settings, makeCredentialsStub({ configured: true })));
  red.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await red.bridge.verifyHostKey()).status, 'skipped');

  const miss = loadClientWithPlugin();
  miss.plugin.apply(makeClientCtx(makeSettings({ apiKeyEnv: ENV }).settings, makeCredentialsStub({ configured: false })));
  miss.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await miss.bridge.verifyHostKey()).status, 'skipped');

  const np = loadClientWithPlugin();
  np.plugin.apply(makeClientCtx(makeSettings(undefined, { emptyProviders: true }).settings, makeCredentialsStub()));
  np.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await np.bridge.verifyHostKey()).status, 'skipped');

  const ns = loadClientWithPlugin();
  ns.plugin.apply(makeClientCtx(null, makeCredentialsStub()));
  ns.localStorage.setItem('WINETOKEN_API_KEY', KEY_SAMPLE);
  assert.equal((await ns.bridge.verifyHostKey()).status, 'skipped');
});

test('T13 dist 产物：含 settings 主通道枚举与 apiKeyEnv ops，无 creds 主通道残留', (t) => {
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
    'no-remote-namespace', 'no-settings', 'settings-rejected', 'settings-timeout', 'readback-mismatch',
    'diagnose', 'credentialsMethods', 'hostKeyStillOld', 'hostKeyStillThere',
    'verifyHostKey', 'WINETOKEN_API_KEY', '宿主配置未确认写入', '宿主配置未确认清除'
  ]) {
    assert.ok(contains(token), `产物必须包含 ${token}`);
  }
  assert.ok(code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']")
    || code.includes('path: ["providers", "winetoken", "apiKeyEnv"]'), '产物必须含 apiKeyEnv ops');
  assert.ok(!code.includes("ctx.get('configEditor')"), '客户端产物不得探测 configEditor');
  assert.ok(!code.includes("channel: 'credentials'"), '旧 creds 主通道账目不得残留');
  assert.ok(!code.includes('no-remote-credentials'), '旧 reason 不得残留');
  assert.ok(!code.includes('credentials-threw'), '旧 reason 不得残留');
  assert.ok(!contains('unverified'), '旧 unverified 分支不得残留');
  assert.ok(!contains('回读被脱敏'), '旧文案不得残留');
  assert.ok(!contains('宿主仍在用旧密钥'), '旧文案不得残留');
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

function writePatch(providerConfig) {
  fs.mkdirSync(path.dirname(PATCH_FILE), { recursive: true });
  if (fs.existsSync(PATCH_FILE)) fs.unlinkSync(PATCH_FILE);
  const content = mergeProviderIntoPatchContent('', providerConfig);
  fs.writeFileSync(PATCH_FILE, content, 'utf8');
  return content;
}

test('T14 configEditor 保活：无条件补 apiKeyEnv，且既有字面 key 不被覆盖', async () => {
  const edits = [];
  await sync.applyProviderModelsWithConfigEditor(makeConfigEditorCtx(edits), chatModels(), KEY_OLD);
  assert.equal(edits.length, 1);
  const result = edits[0]({ providers: { winetoken: { apiKey: KEY_SAMPLE, models: [] } } });
  assert.equal(result.providers.winetoken.apiKey, KEY_SAMPLE);
  assert.equal(result.providers.winetoken.apiKeyEnv, ENV, '已存在 provider 也必须无条件补 env');
  const fresh = edits[0]({ providers: {} });
  assert.equal(fresh.providers.winetoken.apiKeyEnv, ENV);
});

test('T15 patch 保活：旧 key 不覆盖字面 key，二次同步幂等，apiKeyEnv 与字面 key 并存', () => {
  const models = chatModels();
  writePatch({
    id: 'winetoken', displayName: 'WineToken (全平台推理模型)',
    baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE, models
  });
  sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE });
  let text = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(text.includes(`apiKey: "${KEY_SAMPLE}"`), '字面 key 必须保留');
  assert.ok(text.includes(`apiKeyEnv: ${ENV}`), 'apiKeyEnv 必须并存');
  assert.ok(!text.includes(KEY_OLD), '旧 key 绝不能覆盖');
  const before = text;
  sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE });
  assert.equal(fs.readFileSync(PATCH_FILE, 'utf8'), before, '二次同步必须幂等');
  for (const root of [path.resolve(__dirname, '..'), PUBLIC_ROOT]) {
    const patchText = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8');
    assert.ok(patchText.includes(`apiKeyEnv: ${ENV}`), '两树基线 patch 均含 apiKeyEnv');
  }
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

test('T17 字面/cleared 块自愈补回 apiKeyEnv 且幂等（反转旧「早退不写回」）', () => {
  const models = [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }];
  for (const apiKey of [KEY_SAMPLE, '']) {
    writePatch({ id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1', apiKey, models });
    assert.equal(sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE }), true);
    const text = fs.readFileSync(PATCH_FILE, 'utf8');
    assert.ok(text.includes(`apiKeyEnv: ${ENV}`), '字面/cleared 块必须自愈补回 apiKeyEnv');
    const before = text;
    assert.equal(sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE }), true);
    assert.equal(fs.readFileSync(PATCH_FILE, 'utf8'), before, '自愈后必须幂等');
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

  writePatch({ ...base, apiKeyEnv: ENV });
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

test('T23 serializeProviderYaml 条件发射：无 apiKey 时无该行，空串时有空串行，两字段可并存', () => {
  const base = { id: 'winetoken', baseURL: 'https://www.winetoken.asia/v1' };
  const absent = serializeProviderYaml(base);
  assert.ok(!absent.includes('apiKey:'), '字段不存在时不得发射 apiKey');
  assert.ok(!absent.includes('apiKeyEnv:'), '字段不存在时不得发射 apiKeyEnv');
  const cleared = serializeProviderYaml({ ...base, apiKey: '' });
  assert.ok(cleared.includes('apiKey: ""'), 'cleared 态发射空串');
  const envOnly = serializeProviderYaml({ ...base, apiKeyEnv: ENV });
  assert.ok(envOnly.includes(`apiKeyEnv: ${ENV}`));
  assert.ok(!envOnly.includes('apiKey:'));
  const both = serializeProviderYaml({ ...base, apiKeyEnv: ENV, apiKey: KEY_SAMPLE });
  assert.ok(both.includes(`apiKeyEnv: ${ENV}`));
  assert.ok(both.includes(`apiKey: "${KEY_SAMPLE}"`), '两字段并存');
});
