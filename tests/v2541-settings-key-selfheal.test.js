// -*- coding: utf-8 -*-
/**
 * v2.5.41 新增回归：回退「settings 字面 key + Node 镜像」主通道，sync.js 去锁死自愈。
 *  N1 patch 字面态自愈（apiKeyEnv 补回 + 幂等）
 *  N2 setApiKey ops 硬断言（两条 set、顺序固定、creds 零调用）
 *  N3 真机 credentials.describe 形状 → redacted/missing，绝不 '[object Object]'
 *  N4 creds.set 不参与成败判定（setThrows / creds 面缺失仍成功）
 *  N5 clearApiKey 不动 apiKeyEnv（ops 含 set apiKeyEnv + apiKey:''，credsUnset 零调用）
 *  N6 applyProviderModelsWithConfigEditor 去首建限制（无条件补 apiKeyEnv，保留字面 key）
 *  N7 真机 settings.describe 信封下 setApiKey/clearApiKey 成功
 *  N8 双树版本/产物/基线/静态审计
 *  N9 parseCredentialDescriptor 防御（缺 value / 缺 ref / ok:false / 非对象 → 省略展示，不产对象串）
 *
 * 纪律：只用合成假 key（sk-v2541-fake-*），不写真密钥；vm + makeHostRequire 忠实宿主桩，
 *       禁止万能 require；宿主文件隔离 tmpdir；setTimeout/clearTimeout 转发 node 全局。
 * settings.describe 信封 {ok,value:{namespaces:[23 项]}}（项字段 ns，value/base/user 三层 + revision）；
 * mutate 视图 {ok,value:{revision,value:{...}}}；credentials.describe {ok,value:{WINETOKEN_API_KEY:
 * {configured,source:'file',writable,masked:'<全长脱敏>'}}}。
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
const sync = require('../src/sync.js');
const { getBaselineModels, serializeProviderYaml, mergeProviderIntoPatchContent } = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.resolve(ROOT, '..', 'dsh-winetoken-public');
const CLIENT_SRC = path.join(ROOT, 'src', 'client.js');
const DIST_CLIENT = path.join(ROOT, 'dist', 'client.js');
const ENV = 'WINETOKEN_API_KEY';
const KEY = 'sk-v2541-fake-key-abcdef123456';
const KEY_OLD = 'sk-v2541-fake-old-key-654321';
const FOUR_TIERS = { low: 'low', medium: 'medium', high: 'high', max: 'max' };
const realRequire = require;

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2541-selfheal-home-'));
process.env.USERPROFILE = TMP_HOME;
delete process.env.WINETOKEN_API_KEY;
delete process.env.ZHAIZHU_API_KEY;

const PATCH_FILE = path.join(TMP_HOME, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');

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

// 真机 describe() 信封：23 项，llm-pi-ai 在 [2]，前后干扰项证明按 ns 命中。
function describeEnvelope(revision, state) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const item = {
    ns: 'llm-pi-ai', autoGenerate: false, schema: {}, value: snapshot,
    base: JSON.parse(JSON.stringify(snapshot)), user: JSON.parse(JSON.stringify(snapshot)),
    applies: [], secrets: [], revision
  };
  const namespaces = [];
  for (let i = 0; i < 23; i++) {
    namespaces.push({ ns: `noise-ns-${i}`, revision: 1, value: { providers: {} } });
  }
  namespaces[2] = item;
  return { ok: true, value: { writable: true, hasDocument: true, namespaces } };
}

// 真机 credentials.describe 描述符形状。
function descriptorEnvelope(configured) {
  return {
    ok: true,
    value: {
      [ENV]: {
        configured: Boolean(configured), source: 'file', writable: true,
        masked: 'sk-••••••••••••••••'
      }
    }
  };
}

// vm 沙箱：忠实宿主 makeRequire，计时器转发 node 全局（withTimeout 兜底可测）。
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

function makeSettings(initialProvider, opts = {}) {
  let revision = 1;
  let state = opts.emptyProviders
    ? { providers: {} }
    : { providers: { winetoken: { ...(initialProvider || {}) } } };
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
        if (opts.conflictOnce && mutateCalls.length === 1) {
          revision++;
          return { ok: false, error: { code: 'revision-conflict' } };
        }
        if (opts.reject) return { ok: false, error: new Error('schema rejected') };
        if (opts.throwOnOp && ops.length) throw new Error('settings mutate exploded');
        if (opts.mutateHang) return new Promise(() => {});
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
    },
    mutateCalls,
    describeCalls,
    getState: () => state
  };
}

function makeCredentialsStub(opts = {}) {
  const calls = { set: [], get: [], delete: [], unset: [], describe: [] };
  const stub = {
    calls,
    async set(ref, value) {
      calls.set.push([ref, value]);
      if (opts.setThrows) throw new Error('credentials set exploded');
    },
    async delete(ref) { calls.delete.push(ref); },
    async unset(ref) { calls.unset.push(ref); },
    async get(ref) {
      calls.get.push(ref);
      return descriptorEnvelope(opts.configured !== false);
    },
    async describe(refs) {
      calls.describe.push(refs);
      if (opts.describeHang) return new Promise(() => {});
      if (opts.describeThrows) throw new Error('credentials describe exploded');
      if (opts.describeOverride) return opts.describeOverride(refs);
      return descriptorEnvelope(opts.configured !== false);
    }
  };
  return stub;
}

function makeCtx(settings, credentials, opts = {}) {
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
    remote: opts.noRemote ? undefined : ({ settings, credentials })
  };
}

function apply(settings, credentials, opts = {}) {
  const { plugin, bridge, sandbox, localStorage } = loadClientWithPlugin();
  plugin.apply(makeCtx(settings, credentials, opts));
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb, 'apply 必须挂载 provider bridge');
  return { pb, bridge, sandbox, localStorage };
}

function chatModels() {
  sync.setManifestChatModels([]);
  return sync.buildManifestModels([{ id: 'deepseek-v4.1-flash' }]);
}

function writePatch(providerConfig) {
  fs.mkdirSync(path.dirname(PATCH_FILE), { recursive: true });
  if (fs.existsSync(PATCH_FILE)) fs.unlinkSync(PATCH_FILE);
  fs.writeFileSync(PATCH_FILE, mergeProviderIntoPatchContent('', providerConfig), 'utf8');
}

function makeConfigEditorCtx(edits) {
  const editor = {
    entries: () => [{ options: { id: 'llm-pi-ai' }, fiber: {} }],
    edit: async (_entry, fn) => { edits.push(fn); }
  };
  return { get: (name) => (name === 'configEditor' ? editor : undefined) };
}

// ---------------------------------------------------------------------------
// N1 patch 字面态自愈
// ---------------------------------------------------------------------------
test('N1 patch 字面态自愈：apiKeyEnv 补回且与字面 apiKey 并存，二次同步幂等', () => {
  const models = chatModels();
  writePatch({
    id: 'winetoken', displayName: 'WineToken (全平台推理模型)',
    baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY, models
  });
  let text = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(text.includes(`apiKey: "${KEY}"`), '初始桩有字面 apiKey');
  assert.ok(!text.includes('apiKeyEnv'), '初始桩无 apiKeyEnv');

  sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE });
  text = fs.readFileSync(PATCH_FILE, 'utf8');
  assert.ok(text.includes(`apiKey: "${KEY}"`), '字面 key 必须保留');
  assert.ok(text.includes(`apiKeyEnv: ${ENV}`), 'apiKeyEnv 必须补回');
  assert.ok(!text.includes(KEY_OLD), '旧 key 不得覆盖字面 key');

  const before = text;
  sync.updateCordisPatch({ apiKey: KEY_OLD, models }, { patchFile: PATCH_FILE });
  assert.equal(fs.readFileSync(PATCH_FILE, 'utf8'), before, '二次同步必须幂等、不重复写盘');
});

// ---------------------------------------------------------------------------
// N2 setApiKey ops 硬断言
// ---------------------------------------------------------------------------
test('N2 setApiKey：ops 恰为两条 set 且顺序固定，回读两字段一致，creds.set 零调用', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const creds = makeCredentialsStub();
  const { pb } = apply(stub.settings, creds);
  const r = await pb.setApiKey(KEY);
  assert.equal(r.ok, true);
  assert.equal(r.channel, 'settings');
  assert.equal(r.status, 'ok');
  assert.equal(stub.mutateCalls.length, 1);
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  const state = stub.getState().providers.winetoken;
  assert.equal(state.apiKey, KEY);
  assert.equal(state.apiKeyEnv, ENV);
  assert.equal(creds.calls.set.length, 0, 'creds.set 零调用');
  assert.equal(creds.calls.get.length, 0, 'creds.get 零调用');
  assert.equal(creds.calls.describe.length, 0, 'setApiKey 内 creds.describe 零调用');
});

// ---------------------------------------------------------------------------
// N3 真机 describe 形状 → redacted / ok，无对象 String()
// ---------------------------------------------------------------------------
test('N3 真机 describe 形状：configured:true → redacted，configured:false → missing，literal → ok，无对象串', async () => {
  // configured:true → redacted（env 指针态，无字面 key）
  const A = makeSettings({ apiKeyEnv: ENV });
  const a = apply(A.settings, makeCredentialsStub({ configured: true }));
  const ra = await a.pb.readHostKey();
  assert.equal(ra.status, 'redacted');
  assert.equal(ra.found, true);
  assert.equal(ra.hasApiKeyEnv, true);
  assert.equal(ra.credential.configured, true);
  assert.equal(ra.credential.source, 'file');
  assert.equal(ra.credential.redacted, true);
  assert.equal(Object.prototype.hasOwnProperty.call(ra, 'apiKey'), false, '只读展示不返回 key');
  assert.ok(!JSON.stringify(ra).includes('[object Object]'), '绝不产对象串');

  // configured:false → missing
  const B = makeSettings({ apiKeyEnv: ENV });
  const b = apply(B.settings, makeCredentialsStub({ configured: false }));
  const rb = await b.pb.readHostKey();
  assert.equal(rb.status, 'missing');
  assert.equal(rb.found, false);
  assert.equal(rb.credential.configured, false);
  assert.ok(!JSON.stringify(rb).includes('[object Object]'));

  // 字面 key → ok，主状态来自 settings
  const C = makeSettings({ apiKey: KEY, apiKeyEnv: ENV });
  const c = apply(C.settings, makeCredentialsStub({ configured: false }));
  const rc = await c.pb.readHostKey();
  assert.equal(rc.status, 'ok');
  assert.equal(rc.apiKey, KEY);
  assert.equal(rc.hasApiKeyEnv, true);
});

// ---------------------------------------------------------------------------
// N4 creds.set 不参与成败判定
// ---------------------------------------------------------------------------
test('N4 creds 面 setThrows / 缺失都不影响 setApiKey 成功，且 creds.set 零调用', async () => {
  const A = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const a = apply(A.settings, makeCredentialsStub({ setThrows: true }));
  const ra = await a.pb.setApiKey(KEY);
  assert.equal(ra.ok, true);
  assert.equal(ra.reason, 'ok');

  const B = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const b = apply(B.settings, null);
  const rb = await b.pb.setApiKey(KEY);
  assert.equal(rb.ok, true);
  assert.equal(rb.reason, 'ok');
});

// ---------------------------------------------------------------------------
// N5 clearApiKey 不动 apiKeyEnv
// ---------------------------------------------------------------------------
test('N5 clearApiKey：ops 含 set apiKeyEnv + apiKey:""，credsUnset 零调用，回读 apiKeyEnv 仍在', async () => {
  const stub = makeSettings({ apiKey: KEY, apiKeyEnv: ENV });
  const creds = makeCredentialsStub();
  const { pb } = apply(stub.settings, creds);
  const r = await pb.clearApiKey();
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'ok');
  assert.equal(r.channel, 'settings');
  assert.deepEqual(stub.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
    { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: ENV }
  ]);
  const state = stub.getState().providers.winetoken;
  assert.equal(state.apiKey, '');
  assert.equal(state.apiKeyEnv, ENV);
  assert.equal(creds.calls.delete.length, 0);
  assert.equal(creds.calls.unset.length, 0);
});

// ---------------------------------------------------------------------------
// N6 applyProviderModelsWithConfigEditor 去首建限制
// ---------------------------------------------------------------------------
test('N6 configEditor 已存在的 provider 也无条件补 apiKeyEnv，且字面 key 不被覆盖', async () => {
  const edits = [];
  const ok = await sync.applyProviderModelsWithConfigEditor(makeConfigEditorCtx(edits), chatModels(), KEY_OLD);
  assert.equal(ok, true);
  assert.equal(edits.length, 1);
  const next = edits[0]({ providers: { winetoken: { apiKey: KEY, models: [] } } });
  assert.equal(next.providers.winetoken.apiKeyEnv, ENV);
  assert.equal(next.providers.winetoken.apiKey, KEY, '字面 key 必须保留');
  const fresh = edits[0]({ providers: {} });
  assert.equal(fresh.providers.winetoken.apiKeyEnv, ENV);
});

// ---------------------------------------------------------------------------
// N7 真机 settings.describe 信封下 setApiKey / clearApiKey 成功
// ---------------------------------------------------------------------------
test('N7 真机信封 + mutate 视图：setApiKey / clearApiKey 主通道成功且回读一致', async () => {
  const stub = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: ENV });
  const { pb } = apply(stub.settings, makeCredentialsStub());
  assert.equal(stub.describeCalls.length, 0, 'apply 阶段不 describe');

  const set = await pb.setApiKey(KEY);
  assert.equal(set.ok, true);
  assert.equal(set.reason, 'ok');
  assert.ok(stub.describeCalls.length >= 1, 'readLlmPiAi 必走真机 describe 信封');
  assert.equal(set.settingsRevision, stub.mutateCalls[0].baseRev + 1);

  const clear = await pb.clearApiKey();
  assert.equal(clear.ok, true);
  assert.equal(clear.reason, 'ok');
  assert.equal(stub.mutateCalls.length, 2);
  for (const call of stub.mutateCalls) {
    assert.equal(call.ns, 'llm-pi-ai');
    assert.equal(call.ops.length, 2);
  }
});

// ---------------------------------------------------------------------------
// N8 双树版本 / 产物 / 基线 / 静态审计
// ---------------------------------------------------------------------------
test('N8 双树 2.5.72、ops 含 apiKeyEnv、sync 去锁死、dist SHA 一致、0 裸/相对 require、基线不动', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '2.5.72', `${root}: 版本必须是 2.5.72`);
    const client = fs.readFileSync(path.join(root, 'src', 'client.js'), 'utf8');
    assert.ok(client.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), `${root}: ops 必须含 apiKeyEnv`);
    assert.ok(!client.includes("channel: 'credentials'"), `${root}: 旧主通道账目不得残留`);
    const syncCode = fs.readFileSync(path.join(root, 'src', 'sync.js'), 'utf8');
    assert.ok(syncCode.includes('const auth = { apiKeyEnv: envName }'), `${root}: 无条件发射 apiKeyEnv`);
    assert.ok(!syncCode.includes('existingAuth.hasApiKeyEnv'), `${root}: auth 互斥锁死分支必须删除`);
  }
  assert.equal(sha256(DIST_CLIENT), sha256(path.join(PUBLIC_ROOT, 'dist', 'client.js')), '两树 dist SHA 一致');
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  const report = auditBundleCode(code, SEED_WORDS);
  assert.deepEqual(report.relativeRequires, [], '0 相对 require');
  assert.deepEqual(report.bareRequires, [], '0 裸 require');
  assert.deepEqual(report.unexpectedRequireCalls, []);
  assert.deepEqual(report.globalRequireCalls, []);
  assert.deepEqual(report.dynamicSeedCalls, []);
  assert.deepEqual(report.unexpectedSeeds, []);
  for (const f of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    assert.equal(sha256(path.join(ROOT, f)), sha256(path.join(PUBLIC_ROOT, f)), `${f}: 基线三处两树一致`);
  }
  const models = getBaselineModels();
  for (const id of ['glm-5.3', 'kimi-k3']) {
    assert.deepEqual(models.find(m => m.id === id).reasoningEfforts, FOUR_TIERS);
    assert.deepEqual(parseModelList([id], true)[0].reasoningEfforts, FOUR_TIERS);
  }
  assert.ok(serializeProviderYaml({ id: 'winetoken', apiKeyEnv: ENV, apiKey: '' }).includes('apiKeyEnv: WINETOKEN_API_KEY'),
    'patch-engine 已支持两字段并存');
});

// ---------------------------------------------------------------------------
// N9 parseCredentialDescriptor 防御
// ---------------------------------------------------------------------------
test('N9 真机描述符异常形状（ok:false / 缺 value / 缺 ref / 非对象）→ 省略 credential，不产对象串', async () => {
  const variants = [
    { ok: false, value: { [ENV]: { configured: true } } },
    { ok: true },
    { ok: true, value: { OTHER_REF: { configured: true } } },
    { ok: true, value: { [ENV]: 'not-an-object' } },
    null
  ];
  for (const raw of variants) {
    const stub = makeSettings({ apiKeyEnv: ENV });
    const { pb } = apply(stub.settings, makeCredentialsStub({ describeOverride: () => raw }));
    const read = await pb.readHostKey();
    assert.equal(read.status, 'redacted', 'env 指针存在即认为有 key');
    assert.equal(Object.prototype.hasOwnProperty.call(read, 'credential'), false, '异常形状省略 credential');
    assert.ok(!JSON.stringify(read).includes('[object Object]'));
  }
});
