// -*- coding: utf-8 -*-
/**
 * v2.5.72 产物级验收测试（对 dist/client.js）。
 *
 * 纪律：dist/client.js 由构建期（npm run build:client）生成。
 * 产物不存在时每个用例必须"明确 skip 并报出原因"，绝不假绿。
 *
 * 测试矩阵（严格模拟真实浏览器 ESM 二阶段宿主语义）：
 *   1. 阶段隔离冷启动：ESM 顶层导入无 require/module/exports/window.require 不抛错，
 *      阶段 2 factory(seed) 仅消费 SEED_WORDS；
 *   2. 产物兄弟表与凭据桥可用（./update-client.js、WineTokenCredentialBridge）；
 *   3. 产物内部 WineTokenPill SSR 端到端产出余额栏
 *      （同时覆盖 CJS 与 ESM Namespace 两种宿主 seed 形态，确认无已移除的 Studio/Canvas 槽位）；
 *   4. 全量词法静态审计：0 相对 require、0 裸 require、无全局 window.require 泄漏、
 *      seed 桥接目标全 ∈ SEED_WORDS；
 *   5. 负向防护：无 Buffer 沙箱导入/启动/WineTokenPill 首屏渲染不崩溃。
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
  const pillEntry = slotRegistrations.find(
    (entry) => entry && entry.meta && entry.meta.name === 'conversation.composer.dock' && entry.meta.id === 'winetoken-balance'
  );
  return {
    result,
    slotRegistrations,
    WineTokenPill: pillEntry ? pillEntry.Component : null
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
    assert.ok(seed.requested.length >= 1, '阶段 2 应消费宿主 seed');
    const nonSeeds = seed.requested.filter((id) => !SEED_WORDS.includes(id));
    assert.deepEqual(nonSeeds, [], `阶段 2 factory 初始化仅应请求 SEED_WORDS，实际多出: ${nonSeeds.join(', ')}`);
    assert.ok(seed.requested.includes('react'), '应请求 seed: react');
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

// 用例 2：产物内联兄弟表与模块注册表健全（严格无 require/module/exports 沙箱，不含已移除的画布模块）
test('Artifact - 产物仅打包 retained 兄弟模块 ./update-client.js，且无 Canvas 残留', (t) => {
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
    assert.ok(bundled && bundled['./update-client.js'], '产物打包兄弟表应包含 ./update-client.js');
    assert.equal(typeof bundled['./update-client.js'].compare, 'function', 'update-client 应暴露 compare');
    assert.equal(typeof bundled['./update-client.js'].shouldPrompt, 'function', 'update-client 应暴露 shouldPrompt');
    assert.equal(bundled['./canvas-video.js'], undefined, '产物内不应再包含已移除的 ./canvas-video.js');
    assert.equal(bundled['./canvas-reactflow.js'], undefined, '产物内不应再包含已移除的 ./canvas-reactflow.js');
  });
});

// 用例 3：真实产物内部 WineTokenPill SSR 端到端验证（覆盖 CJS 与 ESM Namespace 两种宿主返回形态）
test('Artifact - 产物内部 WineTokenPill SSR 正常渲染且无 Studio/Canvas 槽位（CJS 与 ESM Namespace 双形态）', (t) => {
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
          react: toEsmNamespace(React)
        })
      }
    ];

    for (const tc of cases) {
      const { result, slotRegistrations, WineTokenPill } = materializeAndCollectSlots(code, tc.seed);
      assert.equal(typeof WineTokenPill, 'function', `${tc.label}: 产物应向 conversation.composer.dock 注册 WineTokenPill`);
      assert.equal(slotRegistrations.length, 1, `${tc.label}: 仅应保留 1 个底栏余额胶囊槽位`);
      assert.equal(result.consoleErrors.length, 0, `${tc.label}: materialize 期间不应有 console.error`);

      const html = ReactDOMServer.renderToString(React.createElement(WineTokenPill));
      assert.match(html, /<button/, `${tc.label}: 产物内部 WineTokenPill SSR 应产出按钮元素`);
      assert.match(html, /未配置 Key|余额/, `${tc.label}: 产物内部 WineTokenPill SSR 应产出状态文案`);
      assert.ok(tc.seed.requested.includes('react'), `${tc.label}: 应经 factory 注入解析 react`);
      assert.deepEqual(tc.seed.missing, [], `${tc.label}: 不应产生相对路径模块缺失`);
    }
  });
});

// 用例 4：静态词法审计升级 —— 全量扫描 require* 调用点、window/globalThis.require 访问与 seed 白名单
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
      report.seedBridgeTargets.every((t) => SEED_WORDS.includes(t)),
      `seed 桥接目标应全部属于 SEED_WORDS，实际: ${report.seedBridgeTargets.join(', ')}`
    );
  });
});

// 用例 5：负向防护 / 无 Buffer 沙箱探测
test('Artifact - 无 Buffer 沙箱下导入、初始化与 WineTokenPill 首屏渲染不崩溃', (t) => {
  withArtifact(t, (code) => {
    const React = makeTestReact();
    const ReactDOMServer = realRequire('react-dom/server');
    const seed = makeSeedRequire({ react: React });

    const { result, WineTokenPill } = materializeAndCollectSlots(code, seed, { omitBuffer: true });
    assert.equal(typeof result.sandbox.Buffer, 'undefined', '沙箱全局 Buffer 必须为 undefined');
    assert.equal(result.consoleErrors.length, 0, '无 Buffer 沙箱初始化不应产生 console.error');
    assert.equal(typeof WineTokenPill, 'function', '无 Buffer 沙箱应注册 WineTokenPill');

    const html = ReactDOMServer.renderToString(React.createElement(WineTokenPill));
    assert.match(html, /<button/, '无 Buffer 沙箱下 WineTokenPill 首屏渲染应产出按钮元素');
    assert.match(html, /未配置 Key|余额/, '无 Buffer 沙箱下 WineTokenPill 首屏渲染应产出状态文案');
  });
});
