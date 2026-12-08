// -*- coding: utf-8 -*-
/**
 * v2.5.42 A 项回归：冷启动首载即挂载（loader 晚到/缺席后到达），防"桩测全绿、真机首载失败"假绿。
 *
 * 三层证据：
 *  1. 源码级静态审计：旧静默守卫已移除，setter 陷阱 + 有界重试 + 幂等闸 + 只读状态标记齐备，
 *     全文件唯一 .load 调用点，零 location.reload。
 *  2. 产物级静态审计：dist/client.js（未 minify）同样具备上述结构。
 *  3. 产物级行为测试（忠实宿主阶段隔离桩）：loader 晚到（赋值 / defineProperty）仍注册且只注册一次，
 *     loader 始终缺席则到顶只告警、标记 timeout、不 reload、零 console.error。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC_CLIENT = path.resolve(__dirname, '..', 'src', 'client.js');
const DIST_CLIENT = path.resolve(__dirname, '..', 'dist', 'client.js');
const {
  makeHostRequire,
  runWebBootBundle,
  SEED_WORDS
} = require('./helpers/host-require-stub.cjs');
const realRequire = require;

function makeSeedRequire(overrides = {}) {
  const seedValues = {};
  for (const id of SEED_WORDS) {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) {
      seedValues[id] = overrides[id];
      continue;
    }
    try { seedValues[id] = realRequire(id); } catch (_) { seedValues[id] = {}; }
  }
  return makeHostRequire({ seedValues });
}

function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function assertRobustRegistration(code, label) {
  const clean = stripComments(code);
  assert.doesNotMatch(
    clean,
    /if\s*\(\s*typeof window !== 'undefined'\s*&&\s*window\.__ModuleLoader__\s*\)/,
    `${label}: 旧静默守卫必须移除`
  );
  assert.match(clean, /function\s+__wtDoRegister\s*\(\s*loader\s*\)/, `${label}: 需有健壮注册函数`);
  assert.match(clean, /function\s+__wtInstallSetterTrap\s*\(\s*\)/, `${label}: 需有 setter 陷阱`);
  assert.match(clean, /function\s+__wtScheduleRetry\s*\(\s*\)/, `${label}: 需有有界重试`);
  assert.match(clean, /function\s+registerClientModule\s*\(\s*\)/, `${label}: 需有注册入口`);
  // esbuild 会把 5000 写成 5e3，按数值语义断言而非字面形式
  assert.match(clean, /__wtMaxWaitMs\s*=\s*(?:5000|5e3)\b/, `${label}: 重试上限须为 5s`);
  assert.match(clean, /__WINETOKEN_CLIENT_MODULE_STATE__/, `${label}: 需暴露只读状态标记`);
  for (const s of ['registered', 'pending', 'timeout']) {
    // esbuild 会把单引号统一为双引号，两种形态都接受
    assert.ok(clean.includes(`'${s}'`) || clean.includes(`"${s}"`), `${label}: 状态标记应含 ${s}`);
  }
  const loadCalls = clean.match(/\.load\s*\(/g) || [];
  assert.equal(loadCalls.length, 1, `${label}: 全文件应仅一处 .load 调用（幂等单点）`);
  assert.doesNotMatch(clean, /location\.reload\s*\(/, `${label}: 不得自动 reload`);
}

// 用例 1：源码级静态审计
test('v2542 A - 源码级：健壮注册函数齐备、旧守卫移除、唯一 .load、零 reload', () => {
  assertRobustRegistration(fs.readFileSync(SRC_CLIENT, 'utf8'), 'src/client.js');
});

// 用例 2：产物级静态审计（产物由 build:client 重建，不存在则明确跳过、绝不假绿）
test('v2542 A - 产物级：dist/client.js 保留健壮注册结构', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) {
    t.skip(`dist/client.js 不存在（${DIST_CLIENT}）；产物由构建脚本生成，跳过而非通过。`);
    return;
  }
  assertRobustRegistration(fs.readFileSync(DIST_CLIENT, 'utf8'), 'dist/client.js');
});

// 用例 3：loader 晚到（赋值方式）—— setter 陷阱补注册 + 幂等 + 无 reload
test('v2542 A - loader 晚到（赋值）：setter 陷阱补注册且只注册一次，无 reload、零 console.error', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) { t.skip('dist/client.js 不存在，跳过'); return; }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  const seed = makeSeedRequire({ react: realRequire('react') });
  let reloadCalls = 0;
  const result = runWebBootBundle(code, seed, {
    deferLoader: true,
    filename: DIST_CLIENT,
    windowExtras: { location: { reload() { reloadCalls++; } } },
    afterStage1(ctx) {
      // 注册守卫会在 window 上装 getter/setter 陷阱，故断言"loader 值为空"而非"属性不存在"
      assert.equal(ctx.windowObj.__ModuleLoader__, undefined, '阶段 1 宿主 loader 应缺席');
      assert.equal(ctx.registered.length, 0, 'loader 缺席时不应注册（旧守卫在此静默跳过）');
      assert.equal(ctx.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'pending');
      ctx.windowObj.__ModuleLoader__ = { load(def) { ctx.registered.push(def); } };
      assert.equal(ctx.registered.length, 1, '赋值安装 loader 应立即经 setter 陷阱补注册');
      assert.equal(ctx.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'registered');
      ctx.windowObj.__ModuleLoader__ = { load(def) { ctx.registered.push(def); } };
      assert.equal(ctx.registered.length, 1, '幂等闸应杜绝二次注册');
    }
  });
  assert.ok(result.plugin && typeof result.plugin.apply === 'function', 'factory 应最终可用');
  assert.equal(result.registered.length, 1);
  assert.equal(reloadCalls, 0, '不得调用 location.reload');
  assert.equal(result.consoleErrors.length, 0, '零 console.error');
});

// 用例 4：loader 晚到（defineProperty 方式）—— setter 陷阱失效，有界重试兜底
test('v2542 A - loader 晚到（defineProperty）：有界重试兜底补注册', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) { t.skip('dist/client.js 不存在，跳过'); return; }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  const seed = makeSeedRequire({ react: realRequire('react') });
  let reloadCalls = 0;
  const result = runWebBootBundle(code, seed, {
    deferLoader: true,
    filename: DIST_CLIENT,
    windowExtras: { location: { reload() { reloadCalls++; } } },
    afterStage1(ctx) {
      assert.equal(ctx.registered.length, 0);
      // 宿主用 defineProperty 安装 loader → 赋值 setter 陷阱不会触发
      Object.defineProperty(ctx.windowObj, '__ModuleLoader__', {
        configurable: true, enumerable: true, writable: true,
        value: { load(def) { ctx.registered.push(def); } }
      });
      assert.equal(ctx.registered.length, 0, 'defineProperty 安装不应触发赋值 setter');
      ctx.flushTimers(10);
      assert.equal(ctx.registered.length, 1, '有界重试应兜底补注册');
      assert.equal(ctx.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'registered');
    }
  });
  assert.ok(result.plugin && typeof result.plugin.apply === 'function');
  assert.equal(reloadCalls, 0);
  assert.equal(result.consoleErrors.length, 0);
});

// 用例 5：loader 始终缺席 —— 有界重试到顶只告警、标记 timeout、不 reload
test('v2542 A - loader 始终缺席：重试到顶标记 timeout、只告警、不 reload', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) { t.skip('dist/client.js 不存在，跳过'); return; }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  const seed = makeSeedRequire({ react: realRequire('react') });
  const warnings = [];
  let reloadCalls = 0;
  const result = runWebBootBundle(code, seed, {
    deferLoader: true,
    filename: DIST_CLIENT,
    console: { log() {}, warn(...args) { warnings.push(args); }, error() {} },
    windowExtras: { location: { reload() { reloadCalls++; } } }
  });
  assert.equal(result.registered.length, 0, 'loader 缺席不应注册');
  assert.equal(result.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'pending');
  result.flushTimers(60); // 100ms × 50 = 5000ms 到顶
  assert.equal(result.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'timeout');
  assert.ok(warnings.some(args => String(args[0]).includes('模块注册超时')), '超时应有明确 console.warn');
  assert.equal(reloadCalls, 0, '不得自动 reload');
});

// 用例 6：loader 一开始就存在 —— 立即注册、状态 registered、无告警（既有路径行为不变）
test('v2542 A - loader 就绪：立即注册且状态 registered（既有路径不变）', (t) => {
  if (!fs.existsSync(DIST_CLIENT)) { t.skip('dist/client.js 不存在，跳过'); return; }
  const code = fs.readFileSync(DIST_CLIENT, 'utf8');
  const seed = makeSeedRequire({ react: realRequire('react') });
  const warnings = [];
  const result = runWebBootBundle(code, seed, {
    filename: DIST_CLIENT,
    console: { log() {}, warn(...args) { warnings.push(args); }, error() {} }
  });
  assert.equal(result.registered.length, 1, 'loader 就绪应立即注册');
  assert.equal(result.windowObj.__WINETOKEN_CLIENT_MODULE_STATE__, 'registered');
  assert.equal(warnings.length, 0, '不应有超时告警');
  assert.equal(result.consoleErrors.length, 0);
});
