// -*- coding: utf-8 -*-
/**
 * v2.5.39/v2.5.40 回归：describe() 真机信封形状适配（pickNamespaceView 一行不动）。
 * 真机形状：{ ok, value: { writable, hasDocument, namespaces: [23 项] } }，
 * llm-pi-ai 项在 namespaces[2]，字段为 ns，含 value/base/user 三层与顶层 revision。
 * v2.5.40：readHostKey 主状态来自 creds（describe 信封只用于附加 hasApiKeyEnv）；
 *           setApiKey / clearApiKey 以 creds 为主，settings 仅尽力同步、ops 无 apiKeyEnv。
 *
 * 纪律：只用合成假 key（sk-v2539-fake-*），不写真密钥；vm + makeHostRequire 忠实宿主桩，
 *       禁止万能 require；viewOf/providerOf/readLlmPiAi/writeAuth/pickNamespaceView 一行不动。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { makeHostRequire } = require('./helpers/host-require-stub.cjs');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.resolve(ROOT, '..', 'dsh-winetoken-public');
const CLIENT_SRC = path.join(ROOT, 'src', 'client.js');
const KEY = 'sk-v2539-fake-real-shape-key-abcdef';
const KEY_OLD = 'sk-v2539-fake-old-key-123456';
const realRequire = require;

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

// 真机 describe() 信封：23 项，llm-pi-ai 在 [2]，前后放 ns 不同的干扰项证明按 ns 命中。
function describeEnvelope(revision, state, itemOverride) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const item = (itemOverride && itemOverride(revision, snapshot)) || {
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
    window: { __ModuleLoader__: { load(def) { definitions.push(def); } } },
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

// v2.5.40：creds 桩走 describe 路径（无 get），验证 credsRead 的数组信封防御解析。
function makeCredentialsStub(opts = {}) {
  let stored = opts.initialKey == null ? undefined : opts.initialKey;
  const readValue = () => {
    if (opts.readbackMode === 'redacted') return '******';
    if (opts.readbackMode === 'missing') return undefined;
    return stored;
  };
  const stub = {
    calls: { set: [], delete: [], unset: [], describe: [] },
    async set(ref, value) { stub.calls.set.push([ref, value]); stored = value; },
    async delete(ref) { stub.calls.delete.push(ref); stored = undefined; },
    async unset(ref) { stub.calls.unset.push(ref); stored = undefined; },
    async describe(refs) {
      stub.calls.describe.push(refs);
      return { ok: true, value: [{ ref: refs[0], value: readValue() }] };
    }
  };
  return stub;
}

function makeCtx(settings, creds) {
  return {
    get() { return undefined; }, // configEditor 恒 undefined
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
    remote: {
      settings,
      credentials: creds || makeCredentialsStub({ initialKey: KEY })
    }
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
      return describeEnvelope(revision, state, opts.itemOverride);
    },
    async mutate(ns, ops, baseRev) {
      mutateCalls.push({ ns, ops: JSON.parse(JSON.stringify(ops)), baseRev });
      if (opts.conflictOnce && mutateCalls.length === 1) {
        revision++;
        return { ok: false, error: { code: 'revision-conflict' } };
      }
      if (typeof baseRev === 'number' && baseRev !== revision) {
        return { ok: false, error: { code: 'revision-conflict' } };
      }
      applyOps(state, ops);
      revision++;
      const resultState = JSON.parse(JSON.stringify(state));
      return { ok: true, value: { revision, value: resultState } };
    }
  };
  return { settings, mutateCalls, describeCalls, getState: () => state };
}

async function run(settings, creds) {
  const { plugin, sandbox } = loadClientWithPlugin();
  plugin.apply(makeCtx(settings, creds));
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb && typeof pb.readHostKey === 'function'
    && typeof pb.setApiKey === 'function' && typeof pb.clearApiKey === 'function', '桥必须挂载');
  return { pb, sandbox };
}

// ---------------------------------------------------------------------------
// T1–T8
// ---------------------------------------------------------------------------

test('T1 creds 主状态 + 真机信封附加 hasApiKeyEnv；旧 id/name 项仍兼容', async () => {
  const stub = makeSettings({
    apiKey: KEY_OLD,
    apiKeyEnv: 'WINETOKEN_API_KEY',
    displayName: 'WineToken',
    baseURL: 'https://www.winetoken.asia',
    models: ['glm-5.3']
  });
  const { pb } = await run(stub.settings, makeCredentialsStub({ initialKey: KEY }));
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.found, true);
  assert.equal(read.apiKey, KEY, '主 key 来自 creds');
  assert.equal(read.hasApiKeyEnv, true, '附加信息来自 settings 真机信封');
  assert.ok(stub.describeCalls.length > 0, '必须走 describe 信封');

  // 兼容：项只有 id/name、没有 ns，仍能被 pickNamespaceView 命中（附加信息在）。
  const compat = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' }, {
    itemOverride: (rev, snap) => ({ id: 'llm-pi-ai', name: 'legacy-item', revision: rev, value: snap })
  });
  const compatRun = await run(compat.settings, makeCredentialsStub({ initialKey: KEY }));
  const compatRead = await compatRun.pb.readHostKey();
  assert.equal(compatRead.status, 'ok');
  assert.equal(compatRead.apiKey, KEY);
  assert.equal(compatRead.hasApiKeyEnv, true);
});

test('T2 creds 有值/缺失决定主状态；信封里有无 provider 只影响附加信息', async () => {
  const good = makeSettings({ apiKey: KEY });
  const goodRun = await run(good.settings, makeCredentialsStub({ initialKey: KEY }));
  assert.equal((await goodRun.pb.readHostKey()).status, 'ok');
  assert.equal(good.describeCalls.length, 1);

  const empty = makeSettings(undefined, { emptyProviders: true });
  const emptyRun = await run(empty.settings, makeCredentialsStub({ initialKey: KEY }));
  const emptyRead = await emptyRun.pb.readHostKey();
  assert.equal(emptyRead.status, 'ok', 'settings 无 provider 不再当主判定');
  assert.equal(Object.prototype.hasOwnProperty.call(emptyRead, 'hasApiKeyEnv'), false);
  assert.equal(empty.describeCalls.length, 1);

  const missingRun = await run(makeSettings({ apiKey: KEY }).settings, makeCredentialsStub());
  const missingRead = await missingRun.pb.readHostKey();
  assert.equal(missingRead.status, 'missing');
  assert.equal(missingRead.found, false);
});

test('T3 setApiKey：creds.set + 回读一致，settings ops 仅 set apiKey', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const creds = makeCredentialsStub();
  const { pb } = await run(stub.settings, creds);
  const res = await pb.setApiKey(KEY);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.channel, 'credentials');
  assert.equal(typeof res.settingsRevision, 'number');
  assert.equal(stub.mutateCalls.length, 1);
  assert.equal(stub.mutateCalls[0].ns, 'llm-pi-ai');
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY }
  ]);
  assert.deepEqual(creds.calls.set, [['WINETOKEN_API_KEY', KEY]]);
  const state = stub.getState();
  assert.equal(state.providers.winetoken.apiKey, KEY);
  assert.equal(Object.prototype.hasOwnProperty.call(state.providers.winetoken, 'apiKeyEnv'), true, 'apiKeyEnv 仍在');
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.apiKey, KEY);
  assert.equal(read.hasApiKeyEnv, true);
});

test('T4 clearApiKey：creds.delete 为主，settings ops 仅 set apiKey:""，apiKeyEnv 保留', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const creds = makeCredentialsStub({ initialKey: KEY_OLD });
  const { pb } = await run(stub.settings, creds);
  const res = await pb.clearApiKey();
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(creds.calls.delete.length + creds.calls.unset.length, 1);
  assert.equal(stub.mutateCalls.length, 1);
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' }
  ]);
  const state = stub.getState();
  assert.equal(Object.prototype.hasOwnProperty.call(state.providers.winetoken, 'apiKeyEnv'), true);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'missing');
  assert.equal(read.hasApiKeyEnv, true);
});

test('T5 旧 describe 形状兼容：仍可为 readHostKey 提供 hasApiKeyEnv 附加信息', async () => {
  const state = { providers: { winetoken: { apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' } } };
  const oldStub = {
    describeCalls: 0,
    async describe() {
      oldStub.describeCalls++;
      return { namespaces: [{ id: 'llm-pi-ai', revision: 1, value: JSON.parse(JSON.stringify(state)) }] };
    },
    async mutate() { return { ok: false, error: new Error('read-only stub') }; }
  };
  const oldRun = await run(oldStub, makeCredentialsStub({ initialKey: KEY }));
  const oldRead = await oldRun.pb.readHostKey();
  assert.equal(oldRead.status, 'ok');
  assert.equal(oldRead.apiKey, KEY);
  assert.equal(oldRead.hasApiKeyEnv, true, '旧 id 形状仍能被 pickNamespaceView 命中');
  assert.equal(oldStub.describeCalls, 1);

  const directStub = {
    describeCalls: 0,
    async describe() {
      directStub.describeCalls++;
      return { revision: 1, value: JSON.parse(JSON.stringify(state)) };
    },
    async mutate() { return { ok: false, error: new Error('read-only stub') }; }
  };
  const directRun = await run(directStub, makeCredentialsStub({ initialKey: KEY }));
  const directRead = await directRun.pb.readHostKey();
  assert.equal(directRead.status, 'ok');
  assert.equal(directRead.apiKey, KEY);
  assert.equal(directRead.hasApiKeyEnv, true);
  assert.equal(directStub.describeCalls, 1);
});

test('T6 creds 返回脱敏 → status redacted / found:true，不返回 key', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const { pb } = await run(stub.settings, makeCredentialsStub({ readbackMode: 'redacted' }));
  const read = await pb.readHostKey();
  assert.equal(read.status, 'redacted');
  assert.equal(read.found, true);
  assert.equal(Object.prototype.hasOwnProperty.call(read, 'apiKey'), false, '脱敏不得返回任何 key');
});

test('T7 revision 冲突只在可选 settings 同步：creds.set 一次成功，不受冲突影响', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' }, { conflictOnce: true });
  const creds = makeCredentialsStub();
  const { pb } = await run(stub.settings, creds);
  const res = await pb.setApiKey(KEY);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(creds.calls.set.length, 1, 'creds.set 一次成功');
  assert.equal(stub.mutateCalls.length, 2, 'settings 同步内部只重试一次');
  assert.equal(stub.mutateCalls[0].baseRev, 1);
  assert.equal(stub.mutateCalls[1].baseRev, 2);
  assert.equal(stub.getState().providers.winetoken.apiKey, KEY);
  assert.equal(res.settingsSync, 'ok');
});

test('T8 版本 pin 与双树修复一致：package.json 2.5.40，pickNamespaceView 不动、dist SHA 一致', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.40', `${root}: 版本必须是 2.5.40`);
    const code = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(code.includes('Array.isArray(inner.namespaces)'), `${root}: 必须保留 describe 信封适配`);
    assert.ok(code.includes('v.ns === ns'), `${root}: 数组项匹配必须保留 v.ns`);
    assert.ok(!code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), `${root}: 不得含删除 apiKeyEnv 的 ops`);
  }
  assert.equal(sha256(path.join(ROOT, 'dist', 'client.js')), sha256(path.join(PUBLIC_ROOT, 'dist', 'client.js')),
    '两树 dist/client.js 必须字节一致');
});
