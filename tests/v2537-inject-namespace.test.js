// -*- coding: utf-8 -*-
/**
 * v2.5.37 回归：补 dsh-api-remotes inject 后，
 *  - 两树 package.json 声明 inject + 版本；
 *  - apply 全局登记 remote ctx（双 apply 次序无关）、applyCount 计数、UI 防重复注册；
 *  - readHostKey / setApiKey / clearApiKey 的 no-remote-namespace / no-remote-credentials 细分；
 *  - diagnose() 装后探针只返回布尔/枚举/计数，不返回任何 key；
 *  - v2.5.40 creds 主通道：set/get/delete 必调用，settings 仅尽力同步且 ops 无 apiKeyEnv；
 *  - 产物一致 + 静态审计 0 裸 require / 0 相对 require + 基线三处不动。
 *
 * 纪律：只用合成假 key（sk-v2537-fake-*），不写真密钥；宿主文件在 os.tmpdir() 隔离目录；
 *       ctx 桩用 tests/helpers/host-require-stub.cjs 的 makeHostRequire，禁止万能 require。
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
const { getBaselineModels } = require('../src/patch-engine.js');
const { parseModelList } = require('../src/parser.js');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.resolve(ROOT, '..', 'dsh-winetoken-public');
const CLIENT_SRC = path.join(ROOT, 'src', 'client.js');
const DIST_CLIENT = path.join(ROOT, 'dist', 'client.js');
const KEY = 'sk-v2537-fake-key-abcdef';
const KEY_OLD = 'sk-v2537-old-key-123456';
const FOUR_TIERS = { low: 'low', medium: 'medium', high: 'high', max: 'max' };
const realRequire = require;

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'v2537-home-'));
process.env.USERPROFILE = TMP_HOME;
delete process.env.WINETOKEN_API_KEY;
delete process.env.ZHAIZHU_API_KEY;

function sha256(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function TwoLineWarning(warning) {
  assert.equal(String(warning).split('\n').length, 2, 'warning 必须是两行：现状 + 补救');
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

// v2.5.39：真机 describe() 信封 {ok,value:{namespaces:[...]}}；llm-pi-ai 放在 namespaces[2]，
// 前后放 ns 不同的干扰项，证明是按 ns 命中而非按位置命中。
function describeEnvelope(revision, state) {
  const snapshot = JSON.parse(JSON.stringify(state));
  const item = {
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
// 客户端加载 / ctx 桩（与 v2536 同构，但 remote 可为 undefined，建模真机故障形态）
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
  const definitions = [];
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
      __ModuleLoader__: { load(def) { definitions.push(def); } }
    },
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
  return { plugin, bridge, sandbox, localStorage, warnings, hostRequire };
}

function makeCtx(opts = {}) {
  const registered = opts.registered || [];
  const ctx = {
    get() { return undefined; }, // configEditor 恒 undefined
    layout: { selectPanel() {} },
    remote: opts.remote // undefined = 真机「ctx.remote 整个不存在」形态
  };
  if (!opts.noSlots) {
    ctx.slots = {
      register(meta) { registered.push(meta); return () => {}; },
      inject(_name, fn) {
        if (typeof fn !== 'function') return;
        const res = fn();
        if (res && typeof res.next === 'function') {
          let guard = 0;
          while (!res.next().done && guard++ < 100) {}
        }
      }
    };
  }
  return ctx;
}

function makeSettings(initialProvider, opts = {}) {
  let revision = 1;
  let state = { providers: { winetoken: { ...(initialProvider || {}) } } };
  const mutateCalls = [];
  const settings = {
    async describe() {
      if (opts.describeThrows) throw new Error('describe exploded');
      return describeEnvelope(revision, state);
    },
    async mutate(ns, ops, baseRev) {
      mutateCalls.push({ ns, ops: JSON.parse(JSON.stringify(ops)), baseRev });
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
  return { settings, mutateCalls, getState: () => state };
}

// describe 抛错 + 空 ops mutate 也取不到 view → readLlmPiAi 返回 null
function makeBrokenSettings() {
  return {
    async describe() { throw new Error('describe exploded'); },
    async mutate() { return { ok: false, error: new Error('no view') }; }
  };
}

// 有 view 但 providers.winetoken 不存在 → no-provider（与 no-settings 可区分）
function makeNoProviderSettings() {
  let revision = 1;
  const state = { providers: {} };
  return {
    async describe() {
      return describeEnvelope(revision, state);
    },
    async mutate() { return { ok: false, error: new Error('no provider') }; }
  };
}

function makeCredentialsStub(opts = {}) {
  const calls = { set: [], get: [], delete: [], unset: [], describe: [] };
  let stored = opts.initialKey == null ? undefined : opts.initialKey;
  const readback = () => {
    if (opts.readbackMode === 'redacted') return '******';
    if (opts.readbackMode === 'missing') return undefined;
    if (opts.readbackMode === 'mismatch') return (opts.mismatchValue || 'sk-v2537-other-key');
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

// ---------------------------------------------------------------------------
// T1–T10
// ---------------------------------------------------------------------------

test('T1 inject 声明存在性：两树 package.json 含 conversation + api-remotes，版本 2.5.40', () => {
  for (const root of [ROOT, PUBLIC_ROOT]) {
    const pkgPath = path.join(root, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(pkg.version, '2.5.40', `${root}: 版本必须是 2.5.40`);
    const inject = pkg.dsh && pkg.dsh.client && pkg.dsh.client.inject;
    assert.ok(Array.isArray(inject), `${root}: dsh.client.inject 必须是数组`);
    assert.ok(inject.includes('@deepseek-ai/dsh-client-ui-conversation'), `${root}: 必须保留 conversation`);
    assert.ok(inject.includes('@deepseek-ai/dsh-api-remotes'), `${root}: 必须含 api-remotes`);
  }
});

test('T2 内部 inject 不回退：真实 apply 路径的模块声明 [slots, layout, remote, remote.settings, remote.credentials]', () => {
  const { plugin } = loadClientWithPlugin();
  // vm 沙箱跨 realm 的数组不能与本地数组 deepStrictEqual，按 JSON 字面量比。
  // v2.5.38：运行时 inject 单独列出 remote.settings 与 remote.credentials，缺一即回退到 no-settings。
  assert.equal(
    JSON.stringify(plugin.inject),
    JSON.stringify(['slots', 'layout', 'remote', 'remote.settings', 'remote.credentials'])
  );
  assert.equal(typeof plugin.apply, 'function');
});

test('T3 无 inject 资格：ctx.remote 整个不存在 → no-remote-namespace 细分（v2.5.40 文案）', async () => {
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeCtx({ remote: undefined }));
  const pb = sandbox.window.__winetoken_provider_config_bridge;
  assert.ok(pb && typeof pb.diagnose === 'function', '桥必须挂载且带 diagnose');

  const diag = pb.diagnose();
  assert.equal(diag.bridge, true);
  assert.equal(diag.remote, false);
  assert.equal(diag.applyCount, 1);

  assert.equal((await pb.readHostKey()).status, 'no-remote-namespace');
  assert.equal((await pb.setApiKey(KEY)).reason, 'no-remote-namespace');
  assert.equal((await pb.clearApiKey()).reason, 'no-remote-namespace');

  const saved = await bridge.saveKey(KEY);
  assert.equal(saved.status, 'local-only');
  assert.equal(saved.hostReceived, false);
  assert.equal(saved.hostKeyStillOld, true);
  assert.equal(saved.reason, 'no-remote-namespace');
  assert.match(saved.warning, /命名空间|inject/);
  assert.doesNotMatch(saved.warning, /宿主仍在用旧密钥/);
  TwoLineWarning(saved.warning);

  const cleared = await bridge.clearKey();
  assert.equal(cleared.reason, 'no-remote-namespace');
  assert.match(cleared.warning, /命名空间|inject/);
  TwoLineWarning(cleared.warning);

  const v = await bridge.verifyHostKey();
  assert.equal(v.status, 'skipped');
  assert.ok(!JSON.stringify(v).includes('mismatch'), '绝不误报 mismatch');
});

test('T4 settings 坏但 creds 在：readHostKey/setApiKey 以 creds 为准', async () => {
  const creds = makeCredentialsStub({ initialKey: KEY });
  const { plugin, bridge, sandbox } = loadClientWithPlugin();
  plugin.apply(makeCtx({ remote: { settings: makeBrokenSettings(), credentials: creds } }));
  const pb = sandbox.window.__winetoken_provider_config_bridge;

  assert.equal(pb.diagnose().remote, true, '命名空间已在，与 T3 区分');
  const read = await pb.readHostKey();
  assert.equal(read.status, 'ok', 'settings 坏不影响 creds 主状态');
  assert.equal(read.apiKey, KEY);
  assert.equal(Object.prototype.hasOwnProperty.call(read, 'hasApiKeyEnv'), false, 'settings 挂/坏时省略附加信息');
  const sr = await pb.setApiKey(KEY);
  assert.equal(sr.ok, true);
  assert.equal(sr.settingsSync, 'failed');

  const saved = await bridge.saveKey(KEY);
  assert.equal(saved.success, true);
  assert.equal(saved.hostReceived, true);
  assert.ok(creds.calls.set.length >= 1, 'creds.set 必被调用');
  assert.deepEqual(creds.calls.set[0], ['WINETOKEN_API_KEY', KEY]);
});

test('T5 settings 无 provider 但 creds 有 key → ok；creds missing → missing', async () => {
  const A = loadClientWithPlugin();
  A.plugin.apply(makeCtx({ remote: {
    settings: makeNoProviderSettings(),
    credentials: makeCredentialsStub({ initialKey: KEY })
  } }));
  const ra = await A.sandbox.window.__winetoken_provider_config_bridge.readHostKey();
  assert.equal(ra.status, 'ok', 'settings 无 provider 不再是主判定');
  assert.equal(ra.apiKey, KEY);

  const B = loadClientWithPlugin();
  B.plugin.apply(makeCtx({ remote: {
    settings: makeSettings({ apiKey: KEY }).settings,
    credentials: makeCredentialsStub()
  } }));
  const rb = await B.sandbox.window.__winetoken_provider_config_bridge.readHostKey();
  assert.equal(rb.status, 'missing');
  assert.equal(rb.found, false);
});

test('T6 双 apply 次序无关：桥最终都走有 remote 的那份 ctx，applyCount=2', async () => {
  const run = async (remoteFirst) => {
    const { plugin, sandbox } = loadClientWithPlugin();
    const { settings } = makeSettings({ apiKey: KEY_OLD });
    const creds = makeCredentialsStub({ initialKey: KEY_OLD });
    const remoteCtx = makeCtx({ remote: { settings, credentials: creds } });
    const bareCtx = makeCtx({ remote: undefined });
    if (remoteFirst) {
      plugin.apply(bareCtx);
      plugin.apply(remoteCtx);
    } else {
      plugin.apply(remoteCtx);
      plugin.apply(bareCtx);
    }
    const pb = sandbox.window.__winetoken_provider_config_bridge;
    assert.equal(pb.diagnose().applyCount, 2);
    assert.equal(pb.diagnose().remote, true);
    const r = await pb.readHostKey();
    assert.equal(r.status, 'ok');
    assert.equal(r.apiKey, KEY_OLD, '必须连到有 remote 那份 ctx 的 creds');
    assert.equal(creds.calls.get.length, 1, 'creds 回读恰好一次');
  };
  await run(true);
  await run(false);
});

test('T7 防重复注册：双 apply 下三个 id 各只注册 1 次（含无 slots 的那次）', () => {
  const { settings } = makeSettings({ apiKey: KEY_OLD });
  const expected = [
    'conversation.composer.dock::winetoken-balance',
    'sidebar.panellist::winetoken-studio',
    'main::winetoken-studio'
  ];
  const idsOf = (registered) => registered.map((m) => m.name + '::' + (m.id || m.key));

  const r1 = [];
  const A = loadClientWithPlugin();
  A.plugin.apply(makeCtx({ registered: r1, remote: undefined }));
  A.plugin.apply(makeCtx({ registered: r1, remote: { settings, credentials: makeCredentialsStub() } }));
  assert.deepEqual(idsOf(r1), expected);

  const r2 = [];
  const B = loadClientWithPlugin();
  B.plugin.apply(makeCtx({ registered: r2, remote: { settings, credentials: makeCredentialsStub() } }));
  B.plugin.apply(makeCtx({ registered: r2, remote: undefined }));
  assert.deepEqual(idsOf(r2), expected);

  const r3 = [];
  const C = loadClientWithPlugin();
  C.plugin.apply(makeCtx({ registered: r3, remote: undefined, noSlots: true }));
  C.plugin.apply(makeCtx({ registered: r3, remote: { settings, credentials: makeCredentialsStub() } }));
  assert.deepEqual(idsOf(r3), expected, '无 ctx.slots 的那次 apply 自然跳过注册');
});

test('T8 v2.5.40 creds 主通道回归：set/clear 以 creds 为准，ops 无 apiKeyEnv', async () => {
  // 成功写入 + creds.set + ops 无 apiKeyEnv
  const a = makeSettings({ apiKey: KEY_OLD, apiKeyEnv: 'WINETOKEN_API_KEY' });
  const creds = makeCredentialsStub();
  const A = loadClientWithPlugin();
  A.plugin.apply(makeCtx({ remote: { settings: a.settings, credentials: creds } }));
  const ra = await A.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY);
  assert.equal(ra.ok, true);
  assert.equal(ra.reason, 'ok');
  assert.equal(ra.channel, 'credentials');
  assert.deepEqual(creds.calls.set, [['WINETOKEN_API_KEY', KEY]]);
  assert.deepEqual(a.mutateCalls[0].ops, [
    { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: KEY }
  ]);
  const savedA = await A.bridge.saveKey(KEY);
  assert.equal(savedA.success, true);

  // 回读不一致
  const c = makeCredentialsStub({ readbackMode: 'mismatch' });
  const C = loadClientWithPlugin();
  C.plugin.apply(makeCtx({ remote: { settings: makeSettings({ apiKey: KEY_OLD }).settings, credentials: c } }));
  assert.equal((await C.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY)).reason, 'readback-mismatch');

  // 脱敏算成功，无 unverified
  const d = makeCredentialsStub({ readbackMode: 'redacted' });
  const D = loadClientWithPlugin();
  D.plugin.apply(makeCtx({ remote: { settings: makeSettings({ apiKey: KEY_OLD }).settings, credentials: d } }));
  const rd = await D.sandbox.window.__winetoken_provider_config_bridge.setApiKey(KEY);
  assert.equal(rd.ok, true);
  assert.equal(rd.status, 'redacted');
  const saved = await D.bridge.saveKey(KEY);
  assert.equal(saved.success, true);
  assert.ok(!JSON.stringify(saved).includes('unverified'));
});

test('T9 产物一致：dist 含新枚举/diagnose，两树字节一致，静态审计 0 裸/相对 require', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) {
    t.skip('dist/client.js 不存在；先跑 npm run build:client');
    return;
  }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  for (const token of [
    'no-remote-namespace', 'no-remote-credentials', 'credentials-threw', 'diagnose',
    'credentialsMethods', '__WINETOKEN_REMOTE_CTX__', '__WINETOKEN_APPLY_COUNT__', '__WINETOKEN_SLOTS_REGISTERED__'
  ]) {
    assert.ok(code.includes(token), `dist 必须含 ${token}`);
  }
  assert.ok(!code.includes('no-remote-settings'), '旧 reason 不得残留在产物中');
  assert.ok(!code.includes('readback-env-still-present'), '旧判据不得残留');
  assert.ok(!code.includes('unverified'), '旧 unverified 分支不得残留');
  assert.ok(!code.includes("path: ['providers', 'winetoken', 'apiKeyEnv']"), '产物不得含删除 apiKeyEnv 的 ops');

  const publicDist = path.join(PUBLIC_ROOT, 'dist', 'client.js');
  assert.ok(fs.existsSync(publicDist), '公开树必须有 dist/client.js');
  assert.equal(sha256(DIST_CLIENT), sha256(publicDist), '两树 dist 字节/SHA 必须一致');

  const report = auditBundleCode(code, SEED_WORDS);
  assert.deepEqual(report.relativeRequires, [], '0 相对 require');
  assert.deepEqual(report.bareRequires, [], '0 裸 require');
  assert.deepEqual(report.unexpectedRequireCalls, []);
  assert.deepEqual(report.globalRequireCalls, []);
  assert.deepEqual(report.dynamicSeedCalls, []);
  assert.deepEqual(report.unexpectedSeeds, []);
});

test('T10 基线不动：三处两树一致且 glm-5.3/kimi-k3 四档', () => {
  const models = getBaselineModels();
  const patchText = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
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
    assert.deepEqual(baseline.reasoningEfforts, FOUR_TIERS, `${id} 基线四档`);
    assert.deepEqual(effortsFromYaml(id), FOUR_TIERS, `${id} YAML 四档`);
    const parsed = parseModelList([id], true)[0];
    assert.deepEqual(parsed.reasoningEfforts, FOUR_TIERS, `${id} parser 四档`);
  }
  for (const f of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    assert.equal(sha256(path.join(ROOT, f)), sha256(path.join(PUBLIC_ROOT, f)), `${f} 两树一致`);
  }
});
