// -*- coding: utf-8 -*-
/**
 * v2.5.40 新增回归：密钥保存走 credentials 主通道、apiKeyEnv 永久保留。
 *  - T1 creds.set + 回读一致 → 成功；T2 回读不一致 → 失败；T3 回读脱敏 → 成功
 *  - T4 creds 面缺失 → no-remote-credentials / no-remote-namespace
 *  - T5 所有 settings ops 无 apiKeyEnv（硬断言）+ 宿主 patch 桩的 apiKeyEnv 仍在
 *  - T6 readHostKey 以 creds 为主、settings.describe 永不 resolve（800ms 兜底）
 *  - T7 clearApiKey 不动 apiKeyEnv；T8 creds 抛错 → credentials-threw
 *  - T9 settings.mutate 永不 resolve（1500ms 兜底）不阻塞保存
 *  - T10 双树版本/产物/基线/静态审计；T11 diagnose().credentialsMethods 只含方法名
 *
 * 纪律：只用合成假 key（sk-v2540-fake-*），不写真密钥；vm + makeHostRequire 忠实宿主桩，
 *       禁止万能 require；宿主文件隔离 tmpdir。本文件把 setTimeout/clearTimeout 转发到 node 全局，
 *       否则 withTimeout 的超时兜底无法被测（v2536-v2539 的桩是空实现）。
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
const realRequire = require;

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2540-home-'));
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

function makeCredentialsStub(opts = {}) {
  const calls = { set: [], get: [], delete: [], unset: [], describe: [] };
  let stored = opts.initialKey == null ? undefined : opts.initialKey;
  const readback = () => {
    if (opts.readbackMode === 'missing') return undefined;
    if (opts.readbackMode === 'redacted') return '******';
    if (opts.readbackMode === 'mismatch') return (opts.mismatchValue || 'sk-v2540-other-key');
    if (opts.readbackMode === 'throw') throw new Error('credentials read exploded');
    return stored;
  };
  return {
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
    async get(ref) {
      calls.get.push(ref);
      const v = readback();
      return (v == null) ? { ok: false } : { ok: true, value: v };
    },
    async describe(refs) {
      calls.describe.push(refs);
      return { ok: true, value: [{ ref: refs[0], value: readback() }] };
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
        return describeEnvelope(revision, state);
      },
      async mutate(ns, ops, baseRev) {
        mutateCalls.push({ ns, ops: JSON.parse(JSON.stringify(ops)), baseRev });
        if (opts.mutateHang) return new Promise(() => {});
        applyOps(state, ops);
        revision++;
        return { ok: true, value: { revision, value: JSON.parse(JSON.stringify(state)) } };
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
    ? makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' })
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

test('T1 creds.set 成功 + 回读一致 → ok:true / channel:credentials，set 恰好一次', async () => {
  const { pb, creds } = apply();
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(r.channel, 'credentials');
  assert.deepEqual(creds.calls.set, [['WINETOKEN_API_KEY', KEY]]);
  assert.equal(creds.calls.get.length, 1, '回读一次');
  assert.ok(!('unverified' in r));
});

test('T2 回读不一致 → readback-mismatch；saveKey success:false / hostKeyStillOld:true', async () => {
  const { pb, bridge } = apply({ credentials: makeCredentialsStub({ readbackMode: 'mismatch' }) });
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'readback-mismatch');
  const saved = await bridge.saveKey(KEY);
  assert.equal(saved.success, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'readback-mismatch');
  assert.equal(String(saved.warning).split('\n').length, 2);
});

test('T3 回读脱敏 → ok:true / status:redacted，无 unverified、无「回读被脱敏」文案', async () => {
  const { pb, bridge } = apply({ credentials: makeCredentialsStub({ readbackMode: 'redacted' }) });
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, true);
  assert.equal(r.status, 'redacted');
  assert.equal('unverified' in r, false);
  const saved = await bridge.saveKey(KEY);
  assert.equal(saved.success, true);
  assert.equal('unverified' in saved, false);
  assert.doesNotMatch(JSON.stringify(saved), /回读被脱敏/);
});

test('T4 creds 不可用降级：无 credentials 面 → no-remote-credentials；无 remote → no-remote-namespace', async () => {
  // 无 credentials 面
  const A = apply({ credentials: null });
  assert.equal((await A.pb.setApiKey(KEY)).reason, 'no-remote-credentials');
  const saved = await A.bridge.saveKey(KEY);
  assert.equal(saved.status, 'local-only');
  assert.equal(String(saved.warning).split('\n').length, 2);
  assert.doesNotMatch(saved.warning, /宿主仍在用旧密钥/);

  // 无 remote
  const B = apply({ noRemote: true });
  assert.equal((await B.pb.setApiKey(KEY)).reason, 'no-remote-namespace');
  assert.equal((await B.pb.readHostKey()).status, 'no-remote-namespace');
  assert.equal((await B.pb.clearApiKey()).reason, 'no-remote-namespace');
  const savedB = await B.bridge.saveKey(KEY);
  assert.equal(String(savedB.warning).split('\n').length, 2);
  assert.match(savedB.warning, /命名空间|inject/);
});

test('T5 全程 ops 无 apiKeyEnv（硬断言）+ 宿主 patch 桩的 apiKeyEnv 仍在', async () => {
  const { pb, settingsStub } = apply();
  await pb.setApiKey(KEY);
  await pb.clearApiKey();
  assert.ok(settingsStub.mutateCalls.length >= 2, 'settings 尽力同步至少各调一次');
  for (const call of settingsStub.mutateCalls) {
    assert.equal(JSON.stringify(call.ops).includes('apiKeyEnv'), false, 'ops 绝不能含 apiKeyEnv');
  }
  const patch = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(patch.includes('apiKeyEnv: WINETOKEN_API_KEY'), '宿主 patch 的 apiKeyEnv 必须仍在');
});

test('T6 readHostKey 以 creds 为主：settings.describe 永不 resolve 也不挂起（800ms 兜底）', async () => {
  const hang = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' }, { describeHang: true });
  // A) creds 给 key → ok
  const A = apply({ settings: hang, credentials: makeCredentialsStub({ initialKey: KEY }) });
  const t0 = Date.now();
  const read = await A.pb.readHostKey();
  const elapsed = Date.now() - t0;
  assert.equal(read.status, 'ok');
  assert.equal(read.apiKey, KEY);
  assert.equal(Object.prototype.hasOwnProperty.call(read, 'hasApiKeyEnv'), false, '挂起时省略附加信息');
  assert.ok(elapsed < 2500, `800ms 兜底必须生效，实测 ${elapsed}ms`);

  // B) creds missing → status missing，不依赖 describe 结果
  const B = apply({ settings: hang, credentials: makeCredentialsStub() });
  assert.equal((await B.pb.readHostKey()).status, 'missing');
});

test('T7 clearApiKey 不动 apiKeyEnv：creds.delete/unset 被调用，settings ops 仅 set apiKey:""', async () => {
  const creds = makeCredentialsStub({ initialKey: KEY_OLD });
  const { pb, settingsStub } = apply({ credentials: creds });
  const r = await pb.clearApiKey();
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(creds.calls.delete.length + creds.calls.unset.length, 1);
  assert.equal(settingsStub.mutateCalls.length, 1);
  assert.deepEqual(settingsStub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' }
  ]);
  assert.equal(Object.prototype.hasOwnProperty.call(settingsStub.getState().providers.winetoken, 'apiKeyEnv'), true);
});

test('T8 creds 抛错 → credentials-threw + message 摘要，不无限 pending', async () => {
  // set 抛错
  const A = apply({ credentials: makeCredentialsStub({ setThrows: true }) });
  const ra = await A.pb.setApiKey(KEY);
  assert.equal(ra.ok, false);
  assert.equal(ra.reason, 'credentials-threw');
  assert.match(ra.message, /credentials set exploded/);

  // delete 抛错
  const B = apply({ credentials: makeCredentialsStub({ deleteThrows: true }) });
  const rb = await B.pb.clearApiKey();
  assert.equal(rb.ok, false);
  assert.equal(rb.reason, 'credentials-threw');
  assert.match(rb.message, /credentials delete exploded/);

  // read 抛错
  const C = apply({ credentials: makeCredentialsStub({ readbackMode: 'throw' }) });
  const rc = await C.pb.readHostKey();
  assert.equal(rc.status, 'error');
  assert.equal(rc.reason, 'credentials-threw');
});

test('T9 settings 同步挂起不阻塞：mutate 永不 resolve（1500ms 兜底），setApiKey 成功且 settingsSync:timeout', async () => {
  const hang = makeSettings({ apiKey: KEY_OLD }, { mutateHang: true });
  const { pb } = apply({ settings: hang });
  const t0 = Date.now();
  const r = await pb.setApiKey(KEY);
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, true);
  assert.equal(r.channel, 'credentials');
  assert.equal(r.settingsSync, 'timeout');
  assert.ok(elapsed >= 1400 && elapsed < 3000, `1500ms 兜底必须生效，实测 ${elapsed}ms`);
});

test('T10 双树版本/产物/基线/静态审计：2.5.40、无旧操作串、dist SHA 一致、0 裸/相对 require', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.40', `${root}: 版本必须是 2.5.40`);
    const code = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(!code.includes('readback-env-still-present'), `${root}: 旧判据不得残留`);
    assert.ok(!code.includes('unverified'), `${root}: 旧 unverified 分支不得残留`);
    assert.ok(!code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), `${root}: 不得含删除 apiKeyEnv 的 ops`);
  }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  assert.ok(!code.includes('readback-env-still-present'), 'dist 旧判据不得残留');
  assert.ok(!code.includes('unverified'), 'dist 旧分支不得残留');
  assert.ok(!code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), 'dist 不得含删除 apiKeyEnv 的 ops');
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
  const creds = makeCredentialsStub({ initialKey: KEY });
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
