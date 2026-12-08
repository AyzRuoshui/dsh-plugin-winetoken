// -*- coding: utf-8 -*-
/**
 * v2.5.20 产物级验收测试（对 dist/client.js）。
 *
 * 纪律：dist/client.js 由构建期（npm run build:client）生成。
 * 产物不存在时每个用例必须"明确 skip 并报出原因"，绝不假绿。
 *
 * 测试矩阵（严格模拟真实浏览器 ESM 二阶段宿主语义）：
 *   1. 阶段隔离冷启动：ESM 顶层导入无 require/module/exports/window.require 不抛错，
 *      阶段 2 factory(seed) 仅消费 SEED_WORDS；
 *   2. Studio 载荷可构建 + createStudioHistoryItem 唯一 id（无 sandbox.require/module/exports）；
 *   3. 产物内部 StudioPage / ReactFlowWorkspace SSR 端到端产出 react-flow 树
 *      （同时覆盖 CJS 与 ESM Namespace 两种宿主 seed 形态）；
 *   4. CanvasVideoUtils 可用且 getCanvasVideoUnavailableError() 返回 ''；
 *   5. 全量词法静态审计：0 相对 require、0 裸 require、无全局 window.require 泄漏、
 *      seed 桥接目标全 ∈ SEED_WORDS；
 *   6. 负向防护：无 Buffer 沙箱导入/启动/StudioPage 首屏渲染不崩溃，并标定 memfs-shim 读写行为。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  makeHostRequire,
  runWebBootBundle,
  SEED_WORDS
} = require('./helpers/host-require-stub.cjs');
const { auditBundleCode } = require('../scripts/build-client.cjs');

const DIST_CLIENT = path.resolve(__dirname, '..', 'dist', 'client.js');
const MEMFS_SHIM = path.resolve(__dirname, '..', 'src', 'vendor', 'memfs-shim.cjs');
const realRequire = require;

function skipReason() {
  return `dist/client.js 不存在（${DIST_CLIENT}）；产物由构建脚本生成，跳过产物级验收，绝非通过。`;
}

function withArtifact(t, fn) {
  if (!fs.existsSync(DIST_CLIENT)) {
    t.skip(skipReason());
    return null;
  }
  return fn(fs.readFileSync(DIST_CLIENT, 'utf8'));
}

function makeTestReact() {
  return realRequire('react');
}

function toEsmNamespace(cjsMod) {
  const ns = Object.create(null);
  if (cjsMod && (typeof cjsMod === 'object' || typeof cjsMod === 'function')) {
    for (const key of Object.getOwnPropertyNames(cjsMod)) {
      if (key === '__esModule') continue;
      Object.defineProperty(ns, key, { value: cjsMod[key], enumerable: true });
    }
    if (!Object.prototype.hasOwnProperty.call(ns, 'default')) {
      Object.defineProperty(ns, 'default', { value: cjsMod, enumerable: true });
    }
  }
  Object.defineProperty(ns, Symbol.toStringTag, { value: 'Module' });
  return Object.freeze(ns);
}

// 11 个 seed 全给，未覆盖项按真实模块或最小占位返回。
function makeSeedRequire(overrides = {}) {
  const seedValues = {};
  for (const id of SEED_WORDS) {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) {
      seedValues[id] = overrides[id];
      continue;
    }
    try {
      seedValues[id] = realRequire(id);
    } catch (_) {
      seedValues[id] = {};
    }
  }
  return makeHostRequire({ seedValues });
}

function materializeAndCollectSlots(code, seed, sandboxOptions = {}) {
  const result = runWebBootBundle(code, seed, { filename: DIST_CLIENT, ...sandboxOptions });
  assert.ok(result.plugin && typeof result.plugin.apply === 'function', 'factory 应返回合法插件定义');

  const slotRegistrations = [];
  const mockCtx = {
    slots: {
      register(meta, Component) {
        slotRegistrations.push({ meta, Component });
        return () => {};
      },
      inject(_slotName, fn) {
        if (typeof fn !== 'function') return;
        const res = fn();
        if (res && typeof res.next === 'function') {
          while (!res.next().done) {}
        }
      }
    },
    layout: { selectPanel() {} },
    remote: { credentials: null }
  };

  result.plugin.apply(mockCtx);
  const studioEntry = slotRegistrations.find(
    (entry) => entry && entry.meta && entry.meta.name === 'main' && entry.meta.key === 'winetoken-studio'
  );
  return {
    result,
    slotRegistrations,
    StudioPage: studioEntry ? studioEntry.Component : null
  };
}

// 用例 1：阶段隔离冷启动（阶段 1 严禁出现全局 require/module/exports/window.require 且不触发任何 seed；阶段 2 仅消费 SEED_WORDS）
test('Artifact - 阶段隔离冷启动：ESM 顶层导入无 require 不抛错，阶段 2 factory 仅消费 SEED_WORDS', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const seed = makeSeedRequire({ react: React });
    let result = null;
    assert.doesNotThrow(() => {
      result = runWebBootBundle(code, seed, {
        filename: DIST_CLIENT,
        afterStage1(ctx) {
          assert.equal(ctx.sandbox.require, undefined, '阶段 1 全局不得存在 require');
          assert.equal(ctx.sandbox.module, undefined, '阶段 1 全局不得存在 module');
          assert.equal(ctx.sandbox.exports, undefined, '阶段 1 全局不得存在 exports');
          assert.equal(ctx.windowObj.require, undefined, '阶段 1 window.require 必须为 undefined');
          assert.ok(ctx.registered.length >= 1, '阶段 1 应向 __ModuleLoader__.load 注册定义');
          assert.equal(typeof ctx.registered[0].factory, 'function', '注册定义应含 factory 函数');
          assert.deepEqual(seed.requested, [], '阶段 1 顶层求值不得提前触发任何 seed require');
        }
      });
    }, '浏览器 ESM 二阶段加载与 materialize 不应抛错');

    assert.ok(result && result.plugin && typeof result.plugin.apply === 'function');
    assert.deepEqual(seed.missing, [], '阶段 2 不应产生任何相对模块缺失');
    assert.ok(seed.requested.length >= 3, '阶段 2 应消费宿主 seed');
    const nonSeeds = seed.requested.filter((id) => !SEED_WORDS.includes(id));
    assert.deepEqual(nonSeeds, [], `阶段 2 factory 初始化仅应请求 SEED_WORDS，实际多出: ${nonSeeds.join(', ')}`);
    assert.ok(seed.requested.includes('react'), '应请求 seed: react');
    assert.ok(seed.requested.includes('react/jsx-runtime'), '应请求 seed: react/jsx-runtime');
    assert.ok(seed.requested.includes('react-dom'), '应请求 seed: react-dom');
    assert.equal(result.consoleErrors.length, 0, '冷启动不应产生 console.error');
  });
});

// 用例 1b（v2.5.42 A）：loader 初始缺失仍注册（deferLoader）——覆盖旧守卫静默跳过的真机冷启动路径。
test('Artifact - loader 初始缺失仍补注册：setter 陷阱 + 幂等 + 无 reload + 零 console.error', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const seed = makeSeedRequire({ react: React });
    let reloadCalls = 0;

    const result = runWebBootBundle(code, seed, {
      deferLoader: true,
      filename: DIST_CLIENT,
      windowExtras: { location: { reload() { reloadCalls++; } } },
      afterStage1(ctx) {
        assert.equal(ctx.windowObj.__ModuleLoader__, undefined, '阶段 1 宿主 loader 应缺席');
        assert.equal(ctx.registered.length, 0, 'loader 缺席时阶段 1 不应有注册（旧守卫在此静默跳过）');
        assert.equal(ctx.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'pending', 'loader 缺席时状态应为 pending');
        // 宿主晚到：赋值安装 loader → 触发 setter 陷阱补注册
        ctx.windowObj.__ModuleLoader__ = { load(def) { ctx.registered.push(def); } };
        assert.equal(ctx.registered.length, 1, 'loader 到达后应立即补注册一次');
        assert.equal(ctx.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'registered', '注册后状态应为 registered');
        // 幂等：再次赋值不得重复注册
        ctx.windowObj.__ModuleLoader__ = { load(def) { ctx.registered.push(def); } };
        assert.equal(ctx.registered.length, 1, '幂等闸应杜绝二次注册');
      }
    });

    assert.ok(result.plugin && typeof result.plugin.apply === 'function', 'factory 应最终可用');
    assert.equal(result.registered.length, 1, 'factory 仅注册一次');
    assert.equal(reloadCalls, 0, '不得调用 location.reload');
    assert.equal(result.consoleErrors.length, 0, '零 console.error');
  });
});

// 用例 2：Studio 载荷可构建 + createStudioHistoryItem 唯一 id（严格无 require/module/exports 沙箱）
test('Artifact - Studio 载荷（buildImageRequest / sendImageRequest / buildVideoPayload）可构建且历史项唯一 id', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const seed = makeSeedRequire({ react: React });
    const result = runWebBootBundle(code, seed, { filename: DIST_CLIENT });

    assert.equal(result.sandbox.require, undefined, '沙箱不得注入 global require');
    assert.equal(result.sandbox.module, undefined, '沙箱不得注入 global module');
    assert.equal(result.sandbox.exports, undefined, '沙箱不得注入 global exports');
    assert.ok(result.registered.length >= 1 && result.plugin, 'ModuleLoader 注册与 factory 执行应完成');
    assert.equal(result.sandbox.__WINETOKEN_HOST_REQUIRE__, seed, 'factory 应写入 __WINETOKEN_HOST_REQUIRE__');

    const bundled = result.sandbox.__WINETOKEN_BUNDLED_SIBLINGS__;
    assert.ok(bundled && bundled['./canvas-video.js'], '产物打包兄弟表应包含 ./canvas-video.js');
    const payload = bundled['./canvas-video.js'].buildVideoPayload({ model: 'MiniMax-H3', prompt: 'p' });
    assert.ok(payload && typeof payload === 'object', '产物内 buildVideoPayload 应产出合法 payload');

    const { buildImageRequest, createStudioHistoryItem } = realRequire('../src/client.js');
    const req = buildImageRequest({ apiKey: 'k', model: 'sensenova-u1.5-lite', prompt: 'p', size: '1024x1024' });
    assert.ok(req && req.url && req.method === 'POST' && req.body, 'buildImageRequest 应产出合法请求');
    const item1 = createStudioHistoryItem({ url: 'u', prompt: 'p', model: 'm', size: 's' });
    const item2 = createStudioHistoryItem({ url: 'u', prompt: 'p', model: 'm', size: 's' });
    assert.notEqual(item1.id, item2.id, '历史项 id 应唯一');
  });
});

// 用例 3：真实产物内部 StudioPage / ReactFlowWorkspace SSR 端到端验证（覆盖 CJS 与 ESM Namespace 两种宿主返回形态）
test('Artifact - 产物内部 StudioPage / ReactFlowWorkspace SSR 产出 react-flow 树（CJS 与 ESM Namespace 双形态）', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const ReactDOMServer = realRequire('react-dom/server');

    const cases = [
      {
        label: 'CJS seed 对象',
        seed: makeSeedRequire({ react: React })
      },
      {
        label: 'ESM Namespace seed 对象',
        seed: makeSeedRequire({
          react: toEsmNamespace(React),
          'react/jsx-runtime': toEsmNamespace(realRequire('react/jsx-runtime')),
          'react-dom': toEsmNamespace(realRequire('react-dom'))
        })
      }
    ];

    for (const tc of cases) {
      const { result, StudioPage } = materializeAndCollectSlots(code, tc.seed);
      assert.equal(typeof StudioPage, 'function', `${tc.label}: 产物应向 main 槽位注册 StudioPage`);
      assert.equal(result.consoleErrors.length, 0, `${tc.label}: materialize 期间不应有 console.error`);

      const html = ReactDOMServer.renderToString(React.createElement(StudioPage));
      assert.ok(html.includes('react-flow'), `${tc.label}: 产物内部 StudioPage SSR 应产出 react-flow 树`);
      assert.ok(
        !html.includes('winetoken-canvas-char-deck') &&
        !html.includes('winetoken-canvas-items-area') &&
        !html.includes('React Flow 渲染引擎加载中...'),
        `${tc.label}: 不应退回旧版 LegacyCanvasWorkspace 或降级占位文案`
      );
      assert.ok(tc.seed.requested.includes('react/jsx-runtime'), `${tc.label}: 应经 factory 注入解析 react/jsx-runtime`);
      assert.ok(tc.seed.requested.includes('react-dom'), `${tc.label}: 应经 factory 注入解析 react-dom`);
      assert.deepEqual(tc.seed.missing, [], `${tc.label}: 不应产生相对路径模块缺失`);
    }
  });
});

// 用例 4：视频工具可用且 getCanvasVideoUnavailableError() 返回 ''
test('Artifact - CanvasVideoUtils 可用且 getCanvasVideoUnavailableError() 返回空串', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const seed = makeSeedRequire({ react: React });
    const result = runWebBootBundle(code, seed, { filename: DIST_CLIENT });
    assert.ok(result.registered.length >= 1 && result.plugin, 'factory 应注册并执行');

    const bundled = result.sandbox.__WINETOKEN_BUNDLED_SIBLINGS__;
    const registry = result.windowObj.__WINETOKEN_SIBLING_REGISTRY__;
    const video = bundled && bundled['./canvas-video.js'];
    assert.ok(video && registry && registry['./canvas-video.js'], '产物内应命中并注册 ./canvas-video.js');

    const payload = video.buildVideoPayload({ model: 'MiniMax-H3', prompt: 'p' });
    assert.ok(payload && typeof payload === 'object', 'buildVideoPayload 应产出 payload');

    const { getCanvasVideoUnavailableError } = realRequire('../src/client.js');
    assert.equal(getCanvasVideoUnavailableError(video, null), '');
  });
});

// 用例 5：静态词法审计升级 —— 全量扫描 require* 调用点、window/globalThis.require 访问与 seed 白名单
test('Artifact - 静态词法审计: dist/client.js 零相对/零裸 require、无全局泄漏、seed 全在白名单内', (t) => {
  withArtifact(t, (code) => {
    assert.ok(code.trimStart().startsWith('(() => {'), 'dist/client.js 应采用 IIFE 格式封装');
    const report = auditBundleCode(code, SEED_WORDS);

    assert.deepEqual(report.relativeRequires, [], '产物中不应残留相对 require("./...") / require("../...")');
    assert.deepEqual(report.bareRequires, [], '产物顶层与所有模块闭包内不应存在自由变量裸 require(...)');
    assert.deepEqual(report.unexpectedRequireCalls, [], '产物中不应存在未受 factory 绑定的 require* 调用');
    assert.deepEqual(report.globalRequireCalls, [], '产物中不应存在 window.require(...) / globalThis.require(...) 直接调用');
    assert.deepEqual(report.globalThisRequireAccesses, [], '产物中不应访问 globalThis.require');
    assert.deepEqual(report.unguardedWindowRequireAccesses, [], '产物中不应存在未受 typeof 保护的 window.require 访问');
    assert.deepEqual(report.topLevelModuleExports, [], 'IIFE 产物顶层不应出现 module.exports');
    assert.deepEqual(report.dynamicSeedCalls, [], 'seed 桥接虚拟模块内不得存在动态拼接参数');
    assert.deepEqual(report.unexpectedSeeds, [], 'seed 桥接虚拟模块目标必须全部属于 SEED_WORDS');

    assert.ok(
      report.seedBridgeTargets.includes('react') &&
      report.seedBridgeTargets.includes('react/jsx-runtime') &&
      report.seedBridgeTargets.includes('react-dom'),
      `seed 桥接目标应覆盖 react / react/jsx-runtime / react-dom，实际: ${report.seedBridgeTargets.join(', ')}`
    );
  });
});

// 用例 6：负向防护 / 无 Buffer 沙箱探测 + memfs-shim 读写行为标定（计划风险 1）
test('Artifact - 无 Buffer 沙箱下导入、初始化与 StudioPage 首屏渲染不崩溃，并标定 memfs-shim 读写行为', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const ReactDOMServer = realRequire('react-dom/server');
    const seed = makeSeedRequire({ react: React });

    const { result, StudioPage } = materializeAndCollectSlots(code, seed, { omitBuffer: true });
    assert.equal(typeof result.sandbox.Buffer, 'undefined', '沙箱全局 Buffer 必须为 undefined');
    assert.equal(result.consoleErrors.length, 0, '无 Buffer 沙箱初始化不应产生 console.error');
    assert.equal(typeof StudioPage, 'function', '无 Buffer 沙箱应注册 StudioPage');

    const html = ReactDOMServer.renderToString(React.createElement(StudioPage));
    assert.ok(html.includes('react-flow'), '无 Buffer 沙箱下 StudioPage 首屏渲染仍应产出 react-flow 树');

    // 标定产物内 CanvasProjectStorage 在无 Buffer 下的读取（空库安全）与写入（内部 try/catch 降级返回 false）
    const Storage = result.sandbox.__WINETOKEN_BUNDLED_SIBLINGS__['./canvas-storage.js'].CanvasProjectStorage;
    const storage = new Storage();
    assert.ok(Array.isArray(storage.loadProject().panels), '无 Buffer 空库读取应回退默认工程');
    assert.equal(storage.saveProject(storage.getDefaultProject()), false, '无 Buffer 写入应降级返回 false 而不崩溃');

    // 单独在无 Buffer 沙箱直接加载并探测 memfs-shim.cjs（标定风险 1 真实行为）
    const memfsCode = fs.readFileSync(MEMFS_SHIM, 'utf8');
    const memfsMod = { exports: {} };
    const memfsSandbox = {
      module: memfsMod,
      exports: memfsMod.exports,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      console: { log() {}, warn() {}, error() {} }
    };
    memfsSandbox.globalThis = memfsSandbox;
    memfsSandbox.window = { localStorage: memfsSandbox.localStorage };
    vm.runInNewContext(memfsCode, memfsSandbox, { filename: MEMFS_SHIM });

    assert.equal(memfsMod.exports.fs.existsSync('/__winetoken_web__/probe.json'), false, 'memfs-shim 初始化与 existsSync 不依赖 Buffer');
    assert.throws(
      () => memfsMod.exports.fs.writeFileSync('/__winetoken_web__/probe.json', '{"ok":1}'),
      { name: 'ReferenceError', message: /Buffer is not defined/ },
      '风险 1 标定：当前 memfs-shim 写盘路径在无全局 Buffer 时会抛 ReferenceError: Buffer is not defined'
    );
  });
});
