// -*- coding: utf-8 -*-
/**
 * v2.5.39/v2.5.41 回归：describe() 真机信封形状适配（pickNamespaceView 一行不动）。
 * 真机形状：{ ok, value: { writable, hasDocument, namespaces: [23 项] } }，
 * llm-pi-ai 项在 namespaces[2]，字段为 ns，含 value/base/user 三层与顶层 revision。
 * v2.5.41：主状态来自 settings/Node 镜像；creds.describe 按真机 {configured,source,writable,masked}
 *          形状解析，仅作只读展示；setApiKey / clearApiKey 的 ops 含 apiKey + apiKeyEnv。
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
const ENV = 'WINETOKEN_API_KEY';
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

// v2.5.41：creds 桩走 describe 真机描述符形状（无 get）。
function makeCredentialsStub(opts = {}) {
  const configured = opts.configured == null ? Boolean(opts.initialKey) : opts.configured;
  const stub = {
    calls: { set: [], delete: [], unset: [], describe: [] },
    async set(ref, value) { stub.calls.set.push([ref, value]); },
    async delete(ref) { stub.calls.delete.push(ref); },
    async unset(ref) { stub.calls.unset.push(ref); },
    async describe(refs) {
      stub.calls.describe.push(refs);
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
    remote: { settings, credentials: creds || makeCredentialsStub({ initialKey: KEY }) }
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

test('T1 主状态来自 settings 视图：真机信封用于 provider 读取与 hasApiKeyEnv；旧 id/name 项兼容', async () => {
  const stub = makeSettings({
    apiKey: KEY_OLD,
    apiKeyEnv: ENV,
    displayName: 'WineToken',
    baseURL: 'https://www.winetoken.asia',
    models: ['glm-5.3']
  });
  const { pb } = await run(stub.settings, makeCredentialsStub({ initialKey: KEY }));
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.found, true);
  assert.equal(read.apiKey, KEY_OLD, '主 key 来自 settings 视图，不是 creds');
  assert.equal(read.hasApiKeyEnv, true, '附加信息来自 settings 真机信封');
  assert.ok(stub.describeCalls.length > 0, '必须走 describe 信封');

  // 兼容：项只有 id/name、没有 ns，仍能被 pickNamespaceView 命中（附加信息在）。
  const compat = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV }, {
    itemOverride: (rev, snap) => ({ id: 'llm-pi-ai', name: 'legacy-item', revision: rev, value: snap })
  });
  const compatRun = await run(compat.settings, makeCredentialsStub({ initialKey: KEY }));
  const compatRead = await compatRun.pb.readHostKey();
  assert.equal(compatRead.status, 'ok');
  assert.equal(compatRead.apiKey, KEY_OLD);
  assert.equal(compatRead.hasApiKeyEnv, true);
});

test('T2 settings 视图决定主状态；creds 有无只影响 credential 附加字段', async () => {
  const good = makeSettings({ apiKey: KEY });
  const goodRun = await run(good.settings, makeCredentialsStub({ initialKey: KEY }));
  assert.equal((await goodRun.pb.readHostKey()).status, 'ok');
  assert.equal(good.describeCalls.length, 1);

  const empty = makeSettings(undefined, { emptyProviders: true });
  const emptyRun = await run(empty.settings, makeCredentialsStub({ initialKey: KEY }));
  const emptyRead = await emptyRun.pb.readHostKey();
  assert.equal(emptyRead.status, 'no-provider', 'settings 无 provider 决定主状态');
  assert.equal(empty.describeCalls.length, 1);

  // creds configured:false 且 settings 只有 env 指针 → missing；但 settings 有字面 key 时仍 ok
  const literal = makeSettings({ apiKey: KEY });
  const literalRun = await run(literal.settings, makeCredentialsStub({ configured: false }));
  const literalRead = await literalRun.pb.readHostKey();
  assert.equal(literalRead.status, 'ok');
  assert.equal(literalRead.credential.configured, false, 'creds 只影响展示字段');
});

test('T3 setApiKey：ops 含 set apiKey + set apiKeyEnv，回读一致，creds.set 零调用', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const creds = makeCredentialsStub();
  const { pb } = await run(stub.settings, creds);
  const res = await pb.setApiKey(KEY);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.channel, 'settings');
  assert.equal(typeof res.settingsRevision, 'number');
  assert.equal(stub.mutateCalls.length, 1);
  assert.equal(stub.mutateCalls[0].ns, 'llm-pi-ai');
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  assert.deepEqual(creds.calls.set, [], 'creds.set 零调用');
  const state = stub.getState();
  assert.equal(state.providers.winetoken.apiKey, KEY);
  assert.equal(state.providers.winetoken.apiKeyEnv, ENV);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.apiKey, KEY);
  assert.equal(read.hasApiKeyEnv, true);
});

test('T4 clearApiKey：ops = set apiKey:"" + set apiKeyEnv，apiKeyEnv 保留，credsUnset 零调用', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const creds = makeCredentialsStub({ initialKey: KEY_OLD });
  const { pb } = await run(stub.settings, creds);
  const res = await pb.clearApiKey();
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(creds.calls.delete.length + creds.calls.unset.length, 0, 'credsUnset 零调用');
  assert.equal(stub.mutateCalls.length, 1);
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  const state = stub.getState();
  assert.equal(state.providers.winetoken.apiKey, '');
  assert.equal(Object.prototype.hasOwnProperty.call(state.providers.winetoken, 'apiKeyEnv'), true);
  const read = await pb.readHostKey();
  // cleared 态：字面 key 已空、apiKeyEnv 保留 → 由 creds.describe 决定（此处桩仍 configured:true）。
  assert.equal(read.status, 'redacted');
  assert.equal(read.hasApiKeyEnv, true);
});

test('T5 真机 credentials.describe 描述符形状解析：configured/masked → credential 展示，绝不 String() 对象', async () => {
  const stub = makeSettings({ apiKeyEnv: ENV });
  const creds = {
    calls: { describe: [] },
    async describe(refs) {
      creds.calls.describe.push(refs);
      return {
        ok: true,
        value: {
          [ENV]: { configured: true, source: 'file', writable: true, masked: 'sk-••••••••••••••••' }
        }
      };
    }
  };
  const { pb } = await run(stub.settings, creds);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'redacted');
  assert.equal(read.credential.configured, true);
  assert.equal(read.credential.source, 'file');
  assert.equal(read.credential.redacted, true);
  assert.equal(Object.prototype.hasOwnProperty.call(read.credential, 'masked'), false, '不返回 masked 字符串');
  assert.ok(!JSON.stringify(read).includes('[object Object]'), '绝不 String() 描述符对象');
  assert.equal(creds.calls.describe.length, 1);
});

test('T6 脱敏语义移到 creds 只读展示：附加 credential.redacted:true 不返回 key，主状态仍来自 settings', async () => {
  const stub = makeSettings({ apiKeyEnv: ENV });
  const { pb } = await run(stub.settings, makeCredentialsStub({ configured: true }));
  const read = await pb.readHostKey();
  assert.equal(read.status, 'redacted');
  assert.equal(read.found, true);
  assert.equal(read.credential.redacted, true);
  assert.equal(Object.prototype.hasOwnProperty.call(read, 'apiKey'), false, '不返回 key');

  // 字面 key 来自 settings 时主状态 ok，脱敏只作展示
  const literal = makeSettings({ apiKey: KEY });
  const lr = await run(literal.settings, makeCredentialsStub({ configured: true }));
  const lread = await lr.pb.readHostKey();
  assert.equal(lread.status, 'ok');
  assert.equal(lread.apiKey, KEY);
  assert.equal(lread.credential.redacted, true);
  assert.ok(!JSON.stringify(lread).includes('[object Object]'));
});

test('T7 revision 冲突只影响主通道 settings：每次 mutate 含完整 ops，creds 零调用', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV }, { conflictOnce: true });
  const creds = makeCredentialsStub();
  const { pb } = await run(stub.settings, creds);
  const res = await pb.setApiKey(KEY);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(creds.calls.set.length, 0, 'creds.set 零调用');
  assert.equal(stub.mutateCalls.length, 2, 'settings 内部只重试一次');
  assert.equal(stub.mutateCalls[0].baseRev, 1);
  assert.equal(stub.mutateCalls[1].baseRev, 2);
  for (const call of stub.mutateCalls) {
    assert.deepEqual(call.ops, [
      { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY },
      { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
    ]);
  }
  assert.equal(stub.getState().providers.winetoken.apiKey, KEY);
});

test('T8 版本 pin 与双树修复一致：package.json 2.5.72，pickNamespaceView 不动、dist SHA 一致', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.72', `${root}: 版本必须是 2.5.72`);
    const code = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(code.includes('Array.isArray(inner.namespaces)'), `${root}: 必须保留 describe 信封适配`);
    assert.ok(code.includes('v.ns === ns'), `${root}: 数组项匹配必须保留 v.ns`);
    assert.ok(code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), `${root}: ops 必须含 apiKeyEnv`);
  }
  assert.equal(sha256(path.join(ROOT, 'dist', 'client.js')), sha256(path.join(PUBLIC_ROOT, 'dist', 'client.js')),
    '两树 dist/client.js 必须字节一致');
});
