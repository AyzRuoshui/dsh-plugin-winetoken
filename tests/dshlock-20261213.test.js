// -*- coding: utf-8 -*-
/**
 * dshlock-20261213 回归：大陆加速切换真实生效 / 手动编辑与供应商锁死范围 / writer lock 超时恢复。
 *  N1 切换写入宿主 providers.winetoken.baseURL（真实请求地址），不是只改 UI
 *  N2 写入严格限定 winetoken 子路径，其他供应商零改动、无只读/锁定字段
 *  N3 读路径不再 mutate([]) 抢整份 package.json writer lock
 *  N4 writer lock 超时有限重试后成功，写入单飞串行不并发
 *  N5 持续锁超时返回失败后队列槽释放，下一次写入仍成功（不死锁）
 *  N6 双树版本 / 产物 / 静态审计 / 基线不动
 *
 * 纪律：合成假 key、vm + makeHostRequire 宿主桩、隔离 HOME、零真网络、零真生成。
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
const ENV = 'WINETOKEN_API_KEY';
const KEY = 'sk-v-dshlock-fake-key-123456';
const CN = 'http://8.136.29.218/v1';
const WWW = 'https://www.winetoken.asia/v1';
const LOCK_ERR = 'atomic-write: timed out waiting for the writer lock at C:\\Users\\wweij\\.dsh\\profiles\\desktop\\package.json.lock';
const realRequire = require;

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dshlock-home-'));
process.env.USERPROFILE = TMP_HOME;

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
  const item = {
    ns: 'llm-pi-ai', autoGenerate: false, schema: {}, value: snapshot,
    base: JSON.parse(JSON.stringify(snapshot)), user: JSON.parse(JSON.stringify(snapshot)),
    applies: [], secrets: [], revision
  };
  const namespaces = [];
  for (let i = 0; i < 5; i++) namespaces.push({ ns: `noise-ns-${i}`, revision: 1, value: { providers: {} } });
  namespaces[2] = item;
  return { ok: true, value: { writable: true, hasDocument: true, namespaces } };
}

function descriptorEnvelope() {
  return { ok: true, value: { [ENV]: { configured: true, source: 'file', writable: true, masked: 'sk-•••' } } };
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
  assert.equal(definitions.length, 1, 'client.js 必须登记 1 个插件定义');
  const hostRequire = makeHostRequire({ seedValues: { react: realRequire('react') } });
  const plugin = definitions[0].factory(hostRequire);
  const exported = sandbox.module.exports;
  assert.ok(exported && typeof exported.setBaseEntry === 'function', '必须导出入口切换桥');
  return { plugin, bridge: exported, sandbox, localStorage };
}

function makeSettings(initialProvider = {}, opts = {}) {
  let revision = 1;
  const state = { providers: { winetoken: { ...(initialProvider) } } };
  if (opts.withOtherProvider) {
    state.providers.other = { apiKey: 'other-keep', baseURL: 'https://other.example/v1', models: ['m1'] };
  }
  const mutateCalls = [];
  const describeCalls = [];
  return {
    settings: {
      async describe() {
        describeCalls.push(revision);
        if (opts.describeThrows) throw new Error('describe exploded');
        return describeEnvelope(revision, state);
      },
      async mutate(ns, ops, baseRev) {
        mutateCalls.push({ ns, ops: JSON.parse(JSON.stringify(ops)), baseRev });
        if (opts.mutateHook) {
          const forced = await opts.mutateHook(mutateCalls.length, { ops, baseRev, revision });
          if (forced) return forced;
        }
        if (typeof baseRev === 'number' && baseRev !== revision) {
          return { ok: false, error: { code: 'revision-conflict' } };
        }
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

function makeCredentialsStub() {
  return {
    async set() {},
    async delete() {},
    async unset() {},
    async get() { return descriptorEnvelope(); },
    async describe() { return descriptorEnvelope(); }
  };
}

function apply(settings, credentials, opts = {}) {
  const { plugin, bridge, sandbox, localStorage } = loadClientWithPlugin();
  plugin.apply({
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
    remote: opts.noRemote ? undefined : ({ settings, credentials })
  });
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb, 'apply 必须挂载 provider bridge');
  return { pb, bridge, sandbox, localStorage };
}

function switchEntry(bridge, sandbox, entry) {
  bridge.setBaseEntry(entry);
  const p = sandbox.window.__WINETOKEN_BASE_URL_SYNC_PROMISE__;
  assert.ok(p, '入口切换必须挂载写入 Promise 供核验');
  return p;
}

// ---------------------------------------------------------------------------
test('N1 大陆加速切换真实写入宿主 provider baseURL，不只是改 UI', async () => {
  const stub = makeSettings({ apiKey: KEY, apiKeyEnv: ENV, baseURL: WWW });
  const { bridge, sandbox } = apply(stub.settings, makeCredentialsStub());
  assert.equal(bridge.getBaseUrl(), 'https://www.winetoken.asia');
  assert.equal(bridge.getBaseEntry(), 'www');

  const r = await switchEntry(bridge, sandbox, 'cn');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.baseURL, CN);
  assert.equal(bridge.getBaseEntry(), 'cn');
  assert.equal(bridge.getBaseUrl(), 'http://8.136.29.218');
  assert.equal(stub.getState().providers.winetoken.baseURL, CN, '宿主 settings 的真实地址必须切到大陆');
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'baseURL'], value: CN }
  ]);
  assert.equal(sandbox.window.__WINETOKEN_BASE_URL_SYNC__.ok, true);
});

test('N2 写入只限 winetoken 子路径，其他供应商零改动、无锁定字段', async () => {
  const stub = makeSettings({ apiKey: 'sk-v-dshlock-old-000', apiKeyEnv: ENV, baseURL: WWW }, { withOtherProvider: true });
  const otherBefore = JSON.parse(JSON.stringify(stub.getState().providers.other));
  const { pb, bridge, sandbox } = apply(stub.settings, makeCredentialsStub());

  await pb.setApiKey(KEY);
  await switchEntry(bridge, sandbox, 'cn');

  assert.deepEqual(stub.getState().providers.other, otherBefore, '其他供应商必须逐字未动');
  for (const call of stub.mutateCalls) {
    assert.ok(call.ops.length > 0, '绝不发空 mutation 抢锁');
    for (const op of call.ops) {
      assert.deepEqual(op.path.slice(0, 2), ['providers', 'winetoken'], '写入范围必须只限 winetoken');
    }
  }
  const client = fs.readFileSync(CLIENT_SRC, 'utf8');
  const paths = Array.from(client.matchAll(/path:\s*\['providers',\s*'([^']+)'/g), m => m[1]);
  assert.deepEqual(Array.from(new Set(paths)), ['winetoken'], '源码中所有 provider ops 只指向 winetoken');
  assert.ok(!client.includes('writable: false'), '不得下发只读锁定');
  assert.ok(!client.includes('readOnly: true'), '不得下发只读锁定');
});

test('N3 常规读只用 describe，不额外发 mutate([]) 空读抢锁', async () => {
  const stub = makeSettings({ apiKey: 'sk-v-dshlock-old-001', apiKeyEnv: ENV });
  const { pb } = apply(stub.settings, makeCredentialsStub());
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, true);
  assert.ok(stub.describeCalls.length >= 1, '读必须走只读 describe');
  assert.equal(stub.mutateCalls.length, 1, '常规路径只发一次真实写入，无 mutate([]) 空读');
  assert.ok(stub.mutateCalls.every(c => c.ops.length > 0), '所有 mutation 必须带真实 ops');
});

test('N4 writer lock 超时有限重试后成功，写入严格串行不并发', async () => {
  let active = 0, maxActive = 0, calls = 0;
  const stub = makeSettings({ apiKey: KEY, apiKeyEnv: ENV, baseURL: WWW });
  const orig = stub.settings.mutate;
  stub.settings.mutate = async function (...args) {
    active++; maxActive = Math.max(maxActive, active);
    try {
      calls++;
      if (calls === 1) return { ok: false, error: { message: LOCK_ERR } };
      return await orig.apply(this, args);
    } finally { active--; }
  };
  const { bridge, sandbox } = apply(stub.settings, makeCredentialsStub());
  const r = await switchEntry(bridge, sandbox, 'cn');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(calls >= 2, '锁超时必须触发有限重试');
  assert.equal(maxActive, 1, '写入必须单飞串行，不能并发抢宿主锁');
  assert.equal(stub.getState().providers.winetoken.baseURL, CN);
});

test('N5 持续锁超时失败后队列槽释放，下一次写入仍成功（不死锁）', async () => {
  let fail = true;
  const stub = makeSettings({ apiKey: 'sk-v-dshlock-old-002', apiKeyEnv: ENV, baseURL: WWW });
  const orig = stub.settings.mutate;
  stub.settings.mutate = async function (...args) {
    if (fail) return { ok: false, error: { message: LOCK_ERR } };
    return await orig.apply(this, args);
  };
  const { pb, bridge, sandbox, localStorage } = apply(stub.settings, makeCredentialsStub());
  const r1 = await switchEntry(bridge, sandbox, 'cn');
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'writer-lock-timeout');
  assert.equal(sandbox.window.__WINETOKEN_BASE_URL_SYNC__.reason, 'writer-lock-timeout');

  fail = false;
  const r2 = await pb.setApiKey(KEY);
  assert.equal(r2.ok, true, '上一次失败不得遗留占锁状态');
  assert.equal(stub.getState().providers.winetoken.apiKey, KEY);
});

test('N6 双树 2.5.56、dist SHA 一致、0 裸/相对 require、基线不动', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.59', `${root}: 版本必须是 2.5.59`);
    const client = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(client.includes('const isWriterLockTimeout'), `${root}: 必须有锁超时判定`);
    assert.ok(client.includes('async setBaseURL(url)'), `${root}: 必须有真实落地通道`);
    assert.ok(client.includes('enqueueSettingsWrite'), `${root}: 必须有单飞队列`);
  }
  assert.equal(sha256(DIST_CLIENT), sha256(path.join(PUBLIC_ROOT, 'dist', 'client.js')), '两树 dist SHA 一致');
  const report = auditBundleCode(fs.readFileSync(DIST_CLIENT, 'utf8'), SEED_WORDS);
  assert.deepEqual(report.relativeRequires, [], '0 相对 require');
  assert.deepEqual(report.bareRequires, [], '0 裸 require');
  assert.deepEqual(report.unexpectedRequireCalls, []);
  assert.deepEqual(report.globalRequireCalls, []);
  assert.deepEqual(report.dynamicSeedCalls, []);
  assert.deepEqual(report.unexpectedSeeds, []);
  for (const f of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    assert.equal(sha256(path.join(ROOT, f)), sha256(path.join(PUBLIC_ROOT, f)), `${f}: 两树基线一致`);
  }
});
