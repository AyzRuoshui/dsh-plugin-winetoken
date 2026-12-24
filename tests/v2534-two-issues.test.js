// -*- coding: utf-8 -*-
/**
 * v2.5.34 两处问题回归测试（14 用例）。
 *
 * 纪律：
 *  - 客户端侧测试桩严格按真实宿主 makeRequire 建模：只有 11 个 seed word + 已登记包可用，
 *    相对 require / 裸 fs,path,os 必抛宿主原文 "missed the module table"，绝不用万能 require 桩。
 *  - 线上 manifest 清单为 2026-12-06 只读拉取 results（chat 26（2026-12-16 下架 muse-ember-1.1；此前下架 claude-fable-5-2 / nemotron-3.5-super-vl 后） / image 5 / video 6），
 *    测试内固化 id 集合，不依赖网络。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sync = require('../src/sync.js');
const index = require('../src/index.js');
const { getBaselineModels, mergeProviderIntoPatchContent } = require('../src/patch-engine.js');
const { parseModelList, isNonChatModel } = require('../src/parser.js');
const {
  makeHostRequire,
  HOST_RELATIVE_ERROR
} = require('./helpers/host-require-stub.cjs');

const LIVE_CHAT_IDS = [
  'claude-opus-5-5', 'deepseek-v4-pro', 'deepseek-v4.1-flash',
  'gemini-4-helium', 'gemini-4-neon', 'glm-5.3',
  'glm-5.3-flash', 'glm-5.4', 'gpt-5.6-luna', 'gpt-6-luna', 'gpt-6.3-astra',
  'gpt-6.2-sol', 'grok-4.7', 'hy4', 'hy4.1-flash', 'kimi-k3', 'kimi-k3.1-pro',
  'mimo-v2.6-flash', 'mimo-v2.6-pro', 'minimax-m3.1-flash', 'minimax-m4',
  'muse-spark',
  'qwen-3.8-flash', 'qwen4-max', 'sensenova-6.9-flash', 'step-5'
];
const GENERATION_IDS = [
  'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'grok-imagine-image-2.0',
  'nano-banana-2.1', 'sensenova-u1.6-lite', 'Kling-V3', 'MiniMax-H3',
  'grok-imagine-video-1.5', 'omni-1.2-flash', 'seedance-2.5', 'happywan'
];
const LIVE_IMAGE_IDS = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'grok-imagine-image-2.0', 'nano-banana-2.1', 'nano-banana-3', 'sensenova-u1.6-lite'];
const LIVE_VIDEO_IDS = ['Kling-V3', 'MiniMax-H3', 'grok-imagine-video-1.5', 'omni-1.2-flash', 'seedance-2.5', 'happywan'];
const LIVE_MANIFEST = {
  ok: true,
  updatedAt: 1796563882,
  chatModels: LIVE_CHAT_IDS.map(id => ({ id, name: id, enabled: true })),
  imageModels: LIVE_IMAGE_IDS.map(id => ({ id, name: id, enabled: true })),
  videoModels: LIVE_VIDEO_IDS.map(id => ({ id, name: id, enabled: true }))
};
const KEY_SAMPLE = 'sk-v2534-regression-key';

/** 忠实宿主 require：相对 require / 未登记模块必抛原文错误，不做万能兜底。 */
function makeFaithfulHostRequire() {
  return makeHostRequire({ seedValues: {} });
}

/**
 * 在无顶层 require / window.require 的 VM 沙箱里加载 src/client.js。
 * 通过 module.exports 取凭据桥与 Manifest 管理器；宿主 require 走忠实桩。
 */
function loadClientBridge(opts = {}) {
  const code = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'client.js'), 'utf8');
  const store = new Map();
  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
  const hostRequire = opts.hostRequire || makeFaithfulHostRequire();
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    localStorage,
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    process: { env: {} },
    fetch: opts.fetch || (async () => ({ ok: false })),
    window: {
      __winetoken_remote_credentials: (opts.credentials === undefined ? null : opts.credentials),
      __winetoken_provider_config_bridge: (opts.configBridge === undefined ? null : opts.configBridge)
    },
    module: { exports: {} }
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'src/client.js' });
  const exported = sandbox.module.exports || {};
  assert.equal(typeof exported.WineTokenCredentialBridge?.saveKey, 'function', '客户端必须导出凭据桥供回归断言');
  assert.ok(exported.WineTokenManifestManager, '客户端必须导出 Manifest 管理器');
  return {
    bridge: exported.WineTokenCredentialBridge,
    manager: exported.WineTokenManifestManager,
    sandbox,
    localStorage,
    hostRequire
  };
}

function makeConfigEditorCtx(edits) {
  const editor = {
    entries: () => [{ options: { id: 'llm-pi-ai' }, fiber: {} }],
    edit: async (_entry, fn) => { edits.push(fn); }
  };
  return { get: (name) => (name === 'configEditor' ? editor : null) };
}

function tmpPatchFile(tag) {
  return path.join(os.tmpdir(), `v2534-${tag}-${process.pid}-${Date.now()}.yml`);
}

function resetAllowlist() {
  sync.setManifestChatModels([]); // 清空内存 allowlist，回落基线
}

// ---------------------------------------------------------------------------
// 问题 1：明文 apiKey 进宿主 provider 配置 / 清除 / 保活 / 误报
// ---------------------------------------------------------------------------

test('用例1 - saveKey 成功后必须经凭据桥写入（channel:settings）', async () => {
  const setCalls = [];
  const configBridge = {
    setApiKey: async (key) => { setCalls.push(key); return { ok: true, reason: 'ok', channel: 'settings' }; },
    clearApiKey: async () => ({ ok: true }),
    readHostKey: async () => ({ status: 'ok', found: true, apiKey: '' })
  };
  const credentials = { set: async () => {}, unset: async () => {} };
  const { bridge } = loadClientBridge({ credentials, configBridge });

  const res = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(res.success, true);
  assert.equal(res.hostReceived, true);
  assert.equal(res.channel, 'settings');
  assert.deepEqual(setCalls, [KEY_SAMPLE], 'setApiKey 必须以用户填入的 key 调用');
});

test('用例2 - clearKey 经凭据桥清除，不再直接调用 credentials.unset', async () => {
  let cleared = 0;
  let unsetRef = 0;
  const configBridge = {
    clearApiKey: async () => { cleared++; return { ok: true }; }
  };
  const credentials = { set: async () => {}, unset: async () => { unsetRef++; } };
  const { bridge } = loadClientBridge({ credentials, configBridge });

  const res = await bridge.clearKey();
  assert.equal(cleared, 1, 'clearApiKey 必须被调用一次');
  assert.equal(unsetRef, 0, 'v2.5.36 已删除 credentials.unset 旧通道');
  assert.equal(res.hostCleared, true);
});

test('用例3 - 宿主通道全缺失时必须明确标记「本地已存/宿主未收到」，不得伪装成成功', async () => {
  const hostRequire = makeFaithfulHostRequire();
  // 先证明桩是忠实的：相对 require 与 fs 都必抛宿主原文错误
  assert.throws(() => hostRequire('./sync.js'), (e) => e.message.includes(HOST_RELATIVE_ERROR));
  assert.throws(() => hostRequire('fs'), (e) => e.message.includes(HOST_RELATIVE_ERROR));

  const { bridge, localStorage } = loadClientBridge({
    credentials: null,
    configBridge: null,
    hostRequire
  });
  const res = await bridge.saveKey(KEY_SAMPLE);
  assert.equal(res.success, false, '宿主未收到时绝不能返回 success:true');
  assert.equal(res.status, 'local-only');
  assert.equal(res.localSaved, true);
  assert.equal(res.hostReceived, false);
  assert.equal(res.hostKeyStillOld, true);
  assert.equal(res.reason, 'no-bridge', '无 settings 桥时如实标注');
  assert.match(res.warning, /宿主配置未确认写入/);
  assert.match(res.warning, /对话不会切换/);
  assert.equal(res.warning.split('\n').length, 2, '提示必须是两行：现状 + 补救');
  assert.equal(localStorage.getItem('WINETOKEN_API_KEY'), KEY_SAMPLE, '本地确实已存');
});

test('用例4 - 已有字面 apiKey 在 configEditor 与 cordis.patch.yml 两处保活，不被显式旧 key 覆盖', async () => {
  resetAllowlist();
  sync.setManifestChatModels(LIVE_MANIFEST.chatModels);
  const chatModels = sync.buildManifestModels(LIVE_CHAT_IDS.map(id => ({ id })));

  // configEditor 路径：已有 provider 的字面 key 原样保留，且无条件补 apiKeyEnv（v2.5.41）。
  const edits = [];
  await sync.applyProviderModelsWithConfigEditor(makeConfigEditorCtx(edits), chatModels, KEY_SAMPLE);
  assert.equal(edits.length, 1);
  const kept = edits[0]({ providers: { winetoken: { apiKey: KEY_SAMPLE, models: [] } } });
  assert.equal(kept.providers.winetoken.apiKey, KEY_SAMPLE, '不能传显式旧 key 覆盖字面新 key');
  assert.equal(kept.providers.winetoken.apiKeyEnv, 'WINETOKEN_API_KEY', '已存在 provider 也必须补 env');
  const fresh = edits[0]({ providers: {} });
  assert.equal(fresh.providers.winetoken.apiKeyEnv, 'WINETOKEN_API_KEY');

  const patched = tmpPatchFile('keepalive');
  try {
    // 先用 patch-engine 造一个带字面 key 的干净块，再让 sync 用旧 key 去同步。
    fs.writeFileSync(patched, mergeProviderIntoPatchContent('', {
      id: 'winetoken', displayName: 'WineToken (全平台推理模型)',
      baseURL: 'https://www.winetoken.asia/v1', apiKey: KEY_SAMPLE, models: chatModels
    }));
    sync.updateCordisPatch({ apiKey: KEY_SAMPLE, models: chatModels }, { patchFile: patched });
    let text = fs.readFileSync(patched, 'utf8');
    assert.match(text, /apiKey: "sk-v2534-regression-key"/, 'patch 字面 key 必须保留');
    assert.ok(text.includes('apiKeyEnv: WINETOKEN_API_KEY'), '字面态必须与 apiKeyEnv 并存');

    // 再跑一次带旧 key 的同步：字面 key 不能被覆盖
    sync.updateCordisPatch({ apiKey: 'sk-old-key-should-not-win', models: chatModels }, { patchFile: patched });
    text = fs.readFileSync(patched, 'utf8');
    assert.match(text, /apiKey: "sk-v2534-regression-key"/, '旧 key 绝不能覆盖字面 key');
    assert.ok(!text.includes('sk-old-key-should-not-win'));

    // syncWithHarness 走 configEditor 时同样不注入 key
    const envEdits = [];
    sync.syncWithHarness(chatModels, { ctx: makeConfigEditorCtx(envEdits), apiKey: KEY_SAMPLE });
    await new Promise(resolve => setImmediate(resolve));
    const harnessResult = envEdits[0]({ providers: { winetoken: { apiKey: KEY_SAMPLE } } });
    assert.equal(harnessResult.providers.winetoken.apiKey, KEY_SAMPLE);
  } finally {
    try { fs.unlinkSync(patched); } catch (_) {}
  }
  sync.setManifestChatModels([]);
});

// ---------------------------------------------------------------------------
// 问题 2：宿主 chat 列表 allowlist 闸门 + 基线对齐 + 画布不受影响
// ---------------------------------------------------------------------------

test('用例5 - parseModelList 必须过滤全部 9 个生成模型，两个点名 id 显式命中黑名单', () => {
  assert.equal(isNonChatModel('nano-banana-2.1'), true);
  assert.equal(isNonChatModel('omni-1.2-flash'), true);
  assert.equal(parseModelList(GENERATION_IDS, true).length, 0);
  // heuristicInfer 不再伪装：即使绕过 parseModelList 入口也带 nonChat 标注
  const forced = parseModelList(['nano-banana-2.1', 'omni-1.2-flash'], false);
  assert.equal(forced.length, 0);
});

test('用例6 - buildManifestModels 混喂 26 chat + 9 生成模型时只产出 26 个 chat id', () => {
  const dirty = LIVE_CHAT_IDS.map(id => ({ id })).concat(GENERATION_IDS.map(id => ({ id })));
  const out = sync.buildManifestModels(dirty);
  assert.equal(out.length, 26);
  for (const gen of GENERATION_IDS) {
    assert.ok(!out.some(m => m.id === gen), `生成模型 ${gen} 严禁混入`);
  }
});

test('用例7 - syncWithHarness 的 configEditor payload 只含 allowlist 内的 chat id', async () => {
  resetAllowlist();
  sync.setManifestChatModels(LIVE_MANIFEST.chatModels);
  const dirty = sync.buildManifestModels(LIVE_CHAT_IDS.map(id => ({ id })).concat(GENERATION_IDS.map(id => ({ id }))));
  const edits = [];
  sync.syncWithHarness(dirty, { ctx: makeConfigEditorCtx(edits) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(edits.length, 1, '过滤后非空，必须正常写入');
  const models = edits[0]({ providers: {} }).providers.winetoken.models;
  assert.equal(models.length, 26);
  for (const gen of GENERATION_IDS) {
    assert.ok(!models.some(m => m.id === gen), `宿主列表严禁含 ${gen}`);
  }
  sync.setManifestChatModels([]);
});

test('用例8 - updateCordisPatch 写入临时 patch 后不含任何生成模型 id', () => {
  resetAllowlist();
  sync.setManifestChatModels(LIVE_MANIFEST.chatModels);
  const dirty = LIVE_CHAT_IDS.map(id => ({ id })).concat(GENERATION_IDS.map(id => ({ id })));
  const patched = tmpPatchFile('gate');
  try {
    sync.updateCordisPatch({ models: dirty }, { patchFile: patched });
    const text = fs.readFileSync(patched, 'utf8');
    for (const gen of GENERATION_IDS) {
      assert.ok(!text.includes(`id: ${gen}`), `patch 严禁含 ${gen}`);
    }
    assert.equal((text.match(/^\s+- id: /gm) || []).length, 26);
  } finally {
    try { fs.unlinkSync(patched); } catch (_) {}
  }
  sync.setManifestChatModels([]);
});

test('用例9 - 网关 /v1/models 回退经闸门过滤为空时整块跳过宿主写入', async () => {
  resetAllowlist();
  // 测试隔离：本用例要验证“网关回退被闸门整块跳过”，必须先排空上一用例残留的
  // manifest 缓存，否则 backgroundModelSync 会走缓存回退分支写入模型（误判）。
  const manifestCache = path.join(os.homedir(), '.dsh', 'storages', 'winetoken_manifest.json');
  let savedCache = null;
  try { if (fs.existsSync(manifestCache)) savedCache = fs.readFileSync(manifestCache, 'utf8'); } catch (_) {}
  try { if (fs.existsSync(manifestCache)) fs.unlinkSync(manifestCache); } catch (_) {}
  const origFetch = global.fetch;
  const edits = [];
  const ctx = makeConfigEditorCtx(edits);
  global.fetch = async (url) => {
    if (String(url).includes('/api/subscription/models/manifest')) return { ok: false };
    if (String(url).includes('/v1/models')) {
      return { ok: true, json: async () => ({ data: GENERATION_IDS.concat('ghost-flux-9').map(id => ({ id })) }) };
    }
    return { ok: false };
  };
  try {
    await index.backgroundModelSync(KEY_SAMPLE, ctx);
    assert.equal(edits.length, 0, '生成 id 与未分区 id 必须被闸门拦下，不得触发宿主写入');
  } finally {
    global.fetch = origFetch;
    sync.setManifestChatModels([]);
    try {
      if (savedCache !== null) fs.writeFileSync(manifestCache, savedCache, 'utf8');
      else if (fs.existsSync(manifestCache)) fs.unlinkSync(manifestCache);
    } catch (_) {}
  }
});

test('用例10 - getBaselineModels 必须为 26 个 chat id 且零生成模型', () => {
  const models = getBaselineModels();
  assert.equal(models.length, 28); // 2026-12-20 补 minimax-m4-highspeed 后基线为 28
  const ids = new Set(models.map(m => m.id));
  for (const gen of GENERATION_IDS) {
    assert.ok(!ids.has(gen), `基线严禁含 ${gen}`);
  }
  for (const id of ['glm-5.3', 'kimi-k3']) {
    assert.ok(ids.has(id), `基线必须含线上新增 chat ${id}`);
  }
});

test('用例11 - manifest happy path：喂线上 26 个 chatModels 时宿主列表恰为 26', async () => {
  resetAllowlist();
  sync.setManifestChatModels(LIVE_MANIFEST.chatModels);
  const models = sync.buildManifestModels(LIVE_MANIFEST.chatModels);
  const edits = [];
  sync.syncWithHarness(models, { ctx: makeConfigEditorCtx(edits) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(edits.length, 1, '合法 manifest 不得被闸门误杀');
  assert.equal(edits[0]({ providers: {} }).providers.winetoken.models.length, 26);
  sync.setManifestChatModels([]);
});

test('用例12 - 闸门生效前后生图/视频下拉仍含 nano-banana-2.1 与 omni-1.2-flash', async () => {
  const { manager } = loadClientBridge({ fetch: async () => ({ ok: true, json: async () => LIVE_MANIFEST }) });
  // 闸门生效前：离线兜底表
  assert.ok(manager.getImageModels().some(m => m.id === 'nano-banana-2.1'));
  assert.ok(manager.getVideoModels().some(m => m.id === 'omni-1.2-flash'));
  // 一次 manifest 拉取后：在线映射仍保留
  await manager.fetchManifest(true);
  assert.ok(manager.getImageModels().some(m => m.id === 'nano-banana-2.1'));
  assert.ok(manager.getVideoModels().some(m => m.id === 'omni-1.2-flash'));
});

test('用例13 - 工坊下拉对齐线上 manifest：imageModels=6、videoModels=6', async () => {
  const { manager } = loadClientBridge({ fetch: async () => ({ ok: true, json: async () => LIVE_MANIFEST }) });
  await manager.fetchManifest(true);
  const snap = manager.getSnapshot();
  assert.equal(snap.imageModels.length, 6);
  assert.equal(snap.videoModels.length, 6);
});

test('用例14 - 宿主文本列表与生图/生视频下拉互斥且都非空', async () => {
  resetAllowlist();
  sync.setManifestChatModels(LIVE_MANIFEST.chatModels);
  const chatIds = new Set(sync.buildManifestModels(LIVE_CHAT_IDS.map(id => ({ id }))).map(m => m.id));
  const { manager } = loadClientBridge({ fetch: async () => ({ ok: true, json: async () => LIVE_MANIFEST }) });
  await manager.fetchManifest(true);
  const genIds = new Set(manager.getImageModels().concat(manager.getVideoModels()).map(m => m.id));
  assert.ok(chatIds.size > 0);
  assert.ok(genIds.size > 0);
  const overlap = [...chatIds].filter(id => genIds.has(id));
  assert.deepEqual(overlap, [], '两个面不得有交集');
  sync.setManifestChatModels([]);
});
