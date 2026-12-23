// -*- coding: utf-8 -*-
/**
 * v2.5.41 改造（原 v2.5.40 文件，全部断言按新路线重写）：回退 settings 字面 key + Node 镜像主通道。
 *  - T1 ops 含两条 set 且顺序固定；channel:'settings'；creds.set 零调用
 *  - T2 回读视图 key 不一致 → readback-mismatch；saveKey.success:false / hostKeyStillOld:true
 *  - T3 settings 明文一致 → 成功；脱敏只作 credential.redacted 展示
 *  - T4 creds 面缺失不再是失败；settings 缺失 → no-settings；无 remote → no-remote-namespace
 *  - T5 反转：所有 mutate ops 必含 set apiKeyEnv='WINETOKEN_API_KEY'；patch 桩含该行
 *  - T6 反转：settings 是主通道，describe 挂起 → 失败但 800ms/1500ms 兜底不无限 pending；
 *            creds.describe 挂起 → 省略 credential 不影响主状态
 *  - T7 clearApiKey：ops 含 apiKeyEnv + apiKey:''；credsUnset 零调用；apiKeyEnv 仍在
 *  - T8 creds.describe 抛错 → setApiKey/clearApiKey/readHostKey 主状态仍成立
 *  - T9 反转：settings 主通道 mutate 永不 resolve → settings-timeout，1500ms 兜底生效
 *  - T10 双树版本 2.5.41 / 产物 / 基线 / 静态审计；T11 diagnose().credentialsMethods 只含方法名
 *
 * 纪律：只用合成假 key（sk-v2540-fake-*），不写真密钥；vm + makeHostRequire 忠实宿主桩，
 *       禁止万能 require；宿主文件隔离 tmpdir。本文件把 setTimeout/clearTimeout 转发到 node 全局，
 *       否则 withTimeout 的超时兜底无法被测。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { makeHostRequire } = require('./helpers/host-require-stub.cjs');
const { auditBundleCode, SEED_WORDS } = require('../scripts/build-client.cjs');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.resolve(ROOT, '..', 'dsh-winetoken-public');
const CLIENT_SRC = path.join(ROOT, 'src', 'client.js');
const DIST_CLIENT = path.join(ROOT, 'dist', 'client.js');
const PATCH_FILE = path.join(ROOT, 'cordis.patch.yml');
const KEY = 'sk-v2540-fake-key-abcdef123456';
const KEY_OLD = 'sk-v2540-fake-old-key-654321';
const ENV = 'WINETOKEN_API_KEY';
const realRequire = require;

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2541-v2540-home-'));
process.env.USERPROFILE = TMP_HOME;
delete process.env.WINETOKEN_API_KEY;
delete process.env.ZHAIZHU_API_KEY;

function sha256(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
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
function describeEnvelope(revision, state) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const namespaces = [];
  for (let i = 0; i < 23; i++) {
    namespaces.push({ ns: `noise-ns-${i}`, revision: 1, value: { providers: {} } });
  }
  namespaces[2] = {
    ns: 'llm-pi-ai', autoGenerate: false, schema: {}, value: snapshot,
    base: JSON.parse(JSON.stringify(snapshot)), user: JSON.parse(JSON.stringify(snapshot)),
    applies: [], secrets: [], revision
  };
  return { ok: true, value: { writable: true, hasDocument: true, namespaces } };
}

// 关键：转发 node 全局计时器，让 withTimeout 的超时分支真能被触发。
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
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (h) => clearTimeout(h),
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    process: { env: {} },
    fetch: async () => ({ ok: false }),
    window: { __ModuleLoader__: { load(def) { definitions.push(def); } } },
    module: { exports: {} }
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'src/client.js' });

  assert.equal(definitions.length, 1, 'client.js 必须向 ModuleLoader 登记 1 个插件定义');
  const hostRequire = makeHostRequire({ seedValues: { react: realRequire('react') } });
  const plugin = definitions[0].factory(hostRequire);
  const bridge = sandbox.module.exports && sandbox.module.exports.WineTokenCredentialBridge;
  assert.equal(typeof (bridge && bridge.saveKey), 'function', '必须导出凭据桥');
  return { plugin, bridge, sandbox, localStorage };
}

// v2.5.41：describe 返回真机信封；set 计数保留用于「零调用」断言。
function makeCredentialsStub(opts = {}) {
  const calls = { set: [], get: [], delete: [], unset: [], describe: [] };
  const configured = opts.configured == null ? true : opts.configured;
  return {
    calls,
    async set(ref, value) {
      calls.set.push([ref, value]);
      if (opts.setThrows) throw new Error('credentials set exploded');
    },
    async delete(ref) {
      calls.delete.push(ref);
      if (opts.deleteThrows) throw new Error('credentials delete exploded');
    },
    async unset(ref) { calls.unset.push(ref); },
    async get(ref) { calls.get.push(ref); return { ok: configured }; },
    async describe(refs) {
      calls.describe.push(refs);
      if (opts.describeHang) return new Promise(() => {});
      if (opts.describeThrows) throw new Error('credentials describe exploded');
      return {
        ok: true,
        value: {
          [ENV]: { configured, source: 'file', writable: true, masked: 'sk-••••••••••••••••' }
        }
      };
    }
  };
}

function makeSettings(initialProvider, opts = {}) {
  let revision = 1;
  let state = { providers: { winetoken: { ...(initialProvider || {}) } } };
  const mutateCalls = [];
  const describeCalls = [];
  return {
    settings: {
      async describe() {
        describeCalls.push(revision);
        if (opts.describeHang) return new Promise(() => {});
        if (opts.describeThrows) throw new Error('settings describe exploded');
        return describeEnvelope(revision, state);
      },
      async mutate(ns, ops, baseRev) {
        mutateCalls.push({ ns, ops: JSON.parse(JSON.stringify(ops)), baseRev });
        if (opts.mutateHang) return new Promise(() => {});
        applyOps(state, ops);
        revision++;
        const resultState = JSON.parse(JSON.stringify(state));
        if (opts.readbackOverride) {
          resultState.providers.winetoken = opts.readbackOverride(resultState.providers.winetoken, ops);
        }
        return { ok: true, value: { revision, value: resultState } };
      }
    },
    mutateCalls,
    describeCalls,
    getState: () => state
  };
}

function makeCtx(settings, credentials) {
  return {
    get() { return undefined; },
    slots: {
      register() { return () => {}; },
      inject(_name, fn) {
        if (typeof fn !== 'function') return;
        const res = fn();
        if (res && typeof res.next === 'function') {
          let guard = 0;
          while (!res.next().done && guard++ < 100) {}
        }
      }
    },
    layout: { selectPanel() {} },
    remote: { settings, credentials }
  };
}

function apply(opts = {}) {
  const { plugin, bridge, sandbox, localStorage } = loadClientWithPlugin();
  const settingsStub = opts.settings === undefined
    ? makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV })
    : opts.settings;
  const creds = opts.credentials === undefined ? makeCredentialsStub() : opts.credentials;
  const remote = opts.noRemote ? undefined : { settings: settingsStub.settings, credentials: creds };
  plugin.apply({ ...makeCtx(settingsStub.settings, creds), remote });
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb, 'apply 必须挂载 provider bridge');
  return { pb, bridge, sandbox, localStorage, creds, settingsStub };
}

// ---------------------------------------------------------------------------
// T1–T11
// ---------------------------------------------------------------------------

test('T1 settings 主通道：ops 两条 set 顺序固定 → ok/channel:settings，creds.set 零调用', async () => {
  const { pb, creds, settingsStub } = apply();
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(r.channel, 'settings');
  assert.deepEqual(settingsStub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  assert.deepEqual(creds.calls.set, [], 'creds.set 零调用');
  assert.ok(!('unverified' in r));
});

test('T2 回读视图 apiKey 不一致 → readback-mismatch；saveKey success:false / hostKeyStillOld:true', async () => {
  const settings = makeSettings({ apiKey: KEY_OLD }, {
    readbackOverride: (p) => ({ ...p, apiKey: KEY_OLD })
  });
  const { pb, bridge } = apply({ settings });
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'readback-mismatch');
  const saved = await bridge.saveKey(KEY);
  assert.equal(saved.success, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'readback-mismatch');
  assert.equal(String(saved.warning).split('\n').length, 2);
});

test('T3 settings 明文一致 → 成功；脱敏只作 credential.redacted 展示，无 unverified', async () => {
  const { pb, bridge } = apply({ credentials: makeCredentialsStub({ configured: true }) });
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok', 'settings 字面 key 是明文，不因 creds 脱敏降级');
  assert.equal('unverified' in r, false);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.credential.redacted, true, '脱敏只在只读展示里');
  const saved = await bridge.saveKey(KEY);
  assert.equal(saved.success, true);
  assert.equal('unverified' in saved, false);
  assert.doesNotMatch(JSON.stringify(saved), /回读被脱敏/);
});

test('T4 creds 面缺失不再是失败；settings 缺失 → no-settings；无 remote → no-remote-namespace', async () => {
  // 无 credentials 面：settings 主通道仍成功
  const A = apply({ credentials: null });
  const ra = await A.pb.setApiKey(KEY);
  assert.equal(ra.ok, true);
  assert.equal(ra.reason, 'ok');
  const saved = await A.bridge.saveKey(KEY);
  assert.equal(saved.success, true);

  // 无 settings 面：no-settings
  const bare = loadClientWithPlugin();
  bare.plugin.apply({
    ...makeCtx(null, makeCredentialsStub()),
    remote: { settings: null, credentials: makeCredentialsStub() }
  });
  const rb = await bare.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY);
  assert.equal(rb.ok, false);
  assert.equal(rb.reason, 'no-settings');

  // 无 remote
  const C = apply({ noRemote: true });
  assert.equal((await C.pb.setApiKey(KEY)).reason, 'no-remote-namespace');
  assert.equal((await C.pb.readHostKey()).status, 'no-remote-namespace');
  assert.equal((await C.pb.clearApiKey()).reason, 'no-remote-namespace');
  const savedC = await C.bridge.saveKey(KEY);
  assert.equal(String(savedC.warning).split('\n').length, 2);
  assert.match(savedC.warning, /命名空间|inject/);
});

test('T5 反转：所有 mutate ops 必含 set apiKeyEnv，patch 桩含该行', async () => {
  const { pb, settingsStub } = apply();
  await pb.setApiKey(KEY);
  await pb.clearApiKey();
  assert.ok(settingsStub.mutateCalls.length >= 2, 'settings 主通道至少各调一次');
  for (const call of settingsStub.mutateCalls) {
    assert.deepEqual(call.ops[1], { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV },
      '每次 mutate 必须含 set apiKeyEnv 且值固定');
  }
  const patch = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(patch.includes(`apiKeyEnv: ${ENV}`), '宿主 patch 的 apiKeyEnv 必须仍在');
});

test('T6 反转：settings.describe 挂起 → 兜底不无限 pending；creds.describe 挂起 → 省略 credential 不影响主状态', async () => {
  const hang = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV }, { describeHang: true });

  // A) settings.describe 挂起 → readHostKey 800ms 兜底失败
  const A = apply({ settings: hang });
  const t0 = Date.now();
  const read = await A.pb.readHostKey();
  const elapsed = Date.now() - t0;
  assert.equal(read.status, 'error');
  assert.equal(read.reason, 'settings-timeout');
  assert.ok(elapsed >= 700 && elapsed < 2500, `800ms 兜底必须生效，实测 ${elapsed}ms`);

  // B) settings.describe 挂起 → setApiKey 1500ms 兜底失败
  const hang2 = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV }, { describeHang: true });
  const B = apply({ settings: hang2 });
  const t1 = Date.now();
  const r = await B.pb.setApiKey(KEY);
  const elapsed2 = Date.now() - t1;
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'settings-timeout');
  assert.ok(elapsed2 >= 1400 && elapsed2 < 3000, `1500ms 兜底必须生效，实测 ${elapsed2}ms`);

  // C) creds.describe 挂起 → 省略 credential，主状态仍来自 settings
  const good = makeSettings({ apiKey: KEY, apiKeyEnv: ENV });
  const C = apply({ settings: good, credentials: makeCredentialsStub({ describeHang: true }) });
  const t2 = Date.now();
  const readC = await C.pb.readHostKey();
  const elapsed3 = Date.now() - t2;
  assert.equal(readC.status, 'ok');
  assert.equal(readC.apiKey, KEY);
  assert.equal(Object.prototype.hasOwnProperty.call(readC, 'credential'), false, '挂起时省略 credential');
  assert.ok(elapsed3 < 2500, `800ms 兜底必须生效，实测 ${elapsed3}ms`);
});

test('T7 clearApiKey：ops 含 apiKeyEnv + apiKey:""，credsUnset 零调用，apiKeyEnv 仍在', async () => {
  const creds = makeCredentialsStub();
  const { pb, settingsStub } = apply({ credentials: creds });
  const r = await pb.clearApiKey();
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(creds.calls.delete.length + creds.calls.unset.length, 0, 'credsUnset 零调用');
  assert.equal(settingsStub.mutateCalls.length, 1);
  assert.deepEqual(settingsStub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  assert.equal(settingsStub.getState().providers.winetoken.apiKeyEnv, ENV);
});

test('T8 creds.describe 抛错 → setApiKey/clearApiKey/readHostKey 主状态仍成立', async () => {
  const A = apply({ credentials: makeCredentialsStub({ describeThrows: true }) });
  const ra = await A.pb.setApiKey(KEY);
  assert.equal(ra.ok, true);
  const rc = await A.pb.clearApiKey();
  assert.equal(rc.ok, true);
  const read = await A.pb.readHostKey();
  assert.equal(read.status, 'redacted', 'cleared 态 + creds 抛错 → env 指针存在即认为有 key，只读不可见明文');
  assert.equal(Object.prototype.hasOwnProperty.call(read, 'credential'), false);
});

test('T9 反转：settings 主通道 mutate 永不 resolve → settings-timeout，1500ms 兜底生效', async () => {
  const hang = makeSettings({ apiKey: KEY_OLD }, { mutateHang: true });
  const { pb } = apply({ settings: hang });
  const t0 = Date.now();
  const r = await pb.setApiKey(KEY);
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'settings-timeout');
  assert.ok(elapsed >= 1400 && elapsed < 3000, `1500ms 兜底必须生效，实测 ${elapsed}ms`);
});

test('T10 双树版本/产物/基线/静态审计：2.5.72、ops 含 apiKeyEnv、dist SHA 一致、0 裸/相对 require', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.72', `${root}: 版本必须是 2.5.72`);
    const code = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), `${root}: ops 必须含 apiKeyEnv`);
    assert.ok(!code.includes('unverified'), `${root}: 旧 unverified 分支不得残留`);
    assert.ok(!code.includes('no-remote-credentials'), `${root}: 旧 reason 不得残留`);
    assert.ok(!code.includes('credentials-threw'), `${root}: 旧 reason 不得残留`);
  }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  assert.ok(code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']")
    || code.includes('path: ["providers", "winetoken", "apiKeyEnv"]'), 'dist ops 必须含 apiKeyEnv');
  assert.ok(!code.includes('unverified'), 'dist 旧分支不得残留');
  assert.ok(!code.includes('no-remote-credentials'), 'dist 旧 reason 不得残留');
  assert.ok(!code.includes('credentials-threw'), 'dist 旧 reason 不得残留');
  assert.equal(sha256(DIST_CLIENT), sha256(path.join(PUBLIC_ROOT, 'dist', 'client.js')), '两树 dist SHA 一致');
  const report = auditBundleCode(code, SEED_WORDS);
  assert.deepEqual(report.relativeRequires, [], '0 相对 require');
  assert.deepEqual(report.bareRequires, [], '0 裸 require');
  assert.deepEqual(report.unexpectedRequireCalls, []);
  assert.deepEqual(report.globalRequireCalls, []);
  assert.deepEqual(report.dynamicSeedCalls, []);
  assert.deepEqual(report.unexpectedSeeds, []);
  for (const f of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    assert.equal(sha256(path.join(ROOT, f)), sha256(path.join(PUBLIC_ROOT, f)), `${f} 两树一致（基线不动）`);
  }
});

test('T11 diagnose().credentialsMethods 只含方法名，不返回任何 key/值', async () => {
  const creds = makeCredentialsStub();
  const { pb } = apply({ credentials: creds });
  const diag = pb.diagnose();
  assert.equal(diag.bridge, true);
  assert.equal(diag.credentials, true);
  assert.equal(diag.applyCount, 1);
  assert.deepEqual(Array.from(diag.credentialsMethods).sort(), ['delete', 'describe', 'get', 'set', 'unset']);
  const serialized = JSON.stringify(diag);
  assert.ok(!serialized.includes(KEY), 'diagnose 不得泄露 key');
  assert.ok(!serialized.includes(KEY_OLD), 'diagnose 不得泄露旧 key');
});
