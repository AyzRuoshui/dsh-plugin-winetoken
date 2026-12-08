// -*- coding: utf-8 -*-
/**
 * v2.5.39 回归：describe() 真机信封形状适配（只验 pickNamespaceView 一层）。
 * 真机形状：{ ok, value: { writable, hasDocument, namespaces: [23 项] } }，
 * llm-pi-ai 项在 namespaces[2]，字段为 ns，含 value/base/user 三层与顶层 revision。
 *  - T1 真机信封读到明文 key / apiKeyEnv，无 ns 只有 id/name 的旧项仍匹配；
 *  - T2 信封不被当 view（有 provider 读到 ok；无 provider 才 no-provider）；
 *  - T3 setApiKey 走 settings、revision 前进、ops 精确、回读一致；
 *  - T4 clearApiKey 真机形状不再假成功；
 *  - T5 旧形状（namespaces+id / 直接视图）兼容；
 *  - T6 脱敏状态；T7 revision 冲突一次重试；T8 版本 pin 与双树修复一致。
 *
 * 纪律：只用合成假 key（sk-v2539-fake-*），不写真密钥；vm + makeHostRequire 忠实宿主桩，
 *       禁止万能 require；不改 viewOf/providerOf/readLlmPiAi/writeAuth 等任何其它函数。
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

function makeCtx(settings) {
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
      credentials: { async set() {}, async unset() {} }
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

async function run(settings) {
  const { plugin, sandbox } = loadClientWithPlugin();
  plugin.apply(makeCtx(settings));
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb && typeof pb.readHostKey === 'function'
    && typeof pb.setApiKey === 'function' && typeof pb.clearApiKey === 'function', '桥必须挂载');
  return { pb, sandbox };
}

// ---------------------------------------------------------------------------
// T1–T8
// ---------------------------------------------------------------------------

test('T1 真机信封：readHostKey 读到 ns=llm-pi-ai 的明文 key 与 apiKeyEnv；无 ns 的旧 id/name 项仍匹配', async () => {
  const stub = makeSettings({
    apiKey: KEY,
    apiKeyEnv: 'WINETOKEN_API_KEY',
    displayName: 'WineToken',
    baseURL: 'https://www.winetoken.asia',
    models: ['glm-5.3']
  });
  const { pb } = await run(stub.settings);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.found, true);
  assert.equal(read.apiKey, KEY);
  assert.equal(read.hasApiKeyEnv, true);
  assert.ok(stub.describeCalls.length > 0, '必须走 describe 信封');

  // 兼容：项只有 id/name、没有 ns，仍能被匹配到（不删旧匹配字段）。
  const compat = makeSettings({ apiKey: KEY, apiKeyEnv: 'WINETOKEN_API_KEY' }, {
    itemOverride: (rev, snap) => ({ id: 'llm-pi-ai', name: 'legacy-item', revision: rev, value: snap })
  });
  const compatRun = await run(compat.settings);
  const compatRead = await compatRun.pb.readHostKey();
  assert.equal(compatRead.status, 'ok');
  assert.equal(compatRead.apiKey, KEY);
});

test('T2 信封不被当 view：按 ns 命中项才读得到 provider；无 provider 才是 no-provider', async () => {
  const good = makeSettings({ apiKey: KEY });
  const goodRun = await run(good.settings);
  assert.equal((await goodRun.pb.readHostKey()).status, 'ok');
  assert.equal(good.describeCalls.length, 1, 'readHostKey 只调一次 describe');

  const empty = makeSettings(undefined, { emptyProviders: true });
  const emptyRun = await run(empty.settings);
  const emptyRead = await emptyRun.pb.readHostKey();
  assert.equal(emptyRead.status, 'no-provider', '信封里没有 provider 才该 no-provider');
  assert.equal(empty.describeCalls.length, 1);
});

test('T3 setApiKey 成功：settings 通道 + revision 前进 + ops 精确 + 终态与回读一致', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const { pb } = await run(stub.settings);
  const res = await pb.setApiKey(KEY);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.channel, 'settings');
  assert.equal(typeof res.revision, 'number');
  assert.ok(res.revision > 1, 'revision 必须前进');
  assert.equal(stub.mutateCalls.length, 1);
  assert.equal(stub.mutateCalls[0].ns, 'llm-pi-ai');
  assert.equal(JSON.stringify(stub.mutateCalls[0].ops), JSON.stringify([
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY },
    { op: 'unset', path: ['providers', 'winetoken', 'apiKeyEnv'] }
  ]));
  const state = stub.getState();
  assert.equal(state.providers.winetoken.apiKey, KEY);
  assert.equal(Object.prototype.hasOwnProperty.call(state.providers.winetoken, 'apiKeyEnv'), false);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.apiKey, KEY);
  assert.equal(read.hasApiKeyEnv, false);
});

test('T4 clearApiKey 真机形状不再假成功：实际发出 ops 且回读 key 为空、apiKeyEnv 消失', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const { pb } = await run(stub.settings);
  const res = await pb.clearApiKey();
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(stub.mutateCalls.length, 1, '必须真的发 ops，不能因 provider=null 假成功');
  assert.equal(JSON.stringify(stub.mutateCalls[0].ops), JSON.stringify([
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
    { op: 'unset', path: ['providers', 'winetoken', 'apiKeyEnv'] }
  ]));
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok');
  assert.equal(read.apiKey, '');
  assert.equal(read.hasApiKeyEnv, false);
});

test('T5 旧形状兼容：{namespaces:[{id}]} 与直接视图 {revision,value} 都读得到 key', async () => {
  const state = { providers: { winetoken: { apiKey: KEY } } };
  const oldStub = {
    describeCalls: 0,
    async describe() {
      oldStub.describeCalls++;
      return { namespaces: [{ id: 'llm-pi-ai', revision: 1, value: JSON.parse(JSON.stringify(state)) }] };
    },
    async mutate() { return { ok: false, error: new Error('read-only stub') }; }
  };
  const oldRun = await run(oldStub);
  const oldRead = await oldRun.pb.readHostKey();
  assert.equal(oldRead.status, 'ok');
  assert.equal(oldRead.apiKey, KEY);
  assert.equal(oldStub.describeCalls, 1);

  const directStub = {
    describeCalls: 0,
    async describe() {
      directStub.describeCalls++;
      return { revision: 1, value: JSON.parse(JSON.stringify(state)) };
    },
    async mutate() { return { ok: false, error: new Error('read-only stub') }; }
  };
  const directRun = await run(directStub);
  const directRead = await directRun.pb.readHostKey();
  assert.equal(directRead.status, 'ok');
  assert.equal(directRead.apiKey, KEY);
  assert.equal(directStub.describeCalls, 1);
});

test('T6 脱敏状态：真机信封下 apiKey 为 ****** → readHostKey redacted / found:true，不返回 key', async () => {
  const stub = makeSettings({ apiKey: '******', apiKeyEnv: 'WINETOKEN_API_KEY' });
  const { pb } = await run(stub.settings);
  const read = await pb.readHostKey();
  assert.equal(read.status, 'redacted');
  assert.equal(read.found, true);
  assert.equal(Object.prototype.hasOwnProperty.call(read, 'apiKey'), false, '脱敏不得返回任何 key');
});

test('T7 revision 冲突一次重试：真机信封下首轮冲突、二轮成功，readHostKey/setApiKey 仍正确', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' }, { conflictOnce: true });
  const { pb } = await run(stub.settings);
  const before = await pb.readHostKey();
  assert.equal(before.status, 'ok');
  assert.equal(before.apiKey, KEY_OLD);

  const res = await pb.setApiKey(KEY);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(stub.mutateCalls.length, 2, '只重试一次');
  assert.equal(stub.mutateCalls[0].baseRev, 1);
  assert.equal(stub.mutateCalls[1].baseRev, 2);
  assert.equal(stub.getState().providers.winetoken.apiKey, KEY);
  const after = await pb.readHostKey();
  assert.equal(after.status, 'ok');
  assert.equal(after.apiKey, KEY);
});

test('T8 版本 pin 与双树修复一致：package.json 均为 2.5.39，两树 pickNamespaceView 已拆信封且补 v.ns', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.39', `${root}: 版本必须是 2.5.39`);
    const code = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(code.includes('Array.isArray(inner.namespaces)'), `${root}: 必须拆 describe 信封`);
    assert.ok(code.includes('v.ns === ns'), `${root}: 数组项匹配必须补 v.ns`);
  }
  assert.equal(sha256(path.join(ROOT, 'dist', 'client.js')), sha256(path.join(PUBLIC_ROOT, 'dist', 'client.js')),
    '两树 dist/client.js 必须字节一致');
});
