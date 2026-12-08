// -*- coding: utf-8 -*-
/**
 * v2.5.20 忠实 makeRequire 宿主桩与浏览器 ESM 二阶段沙箱（测试用）。
 *
 * 真实 DSH 宿主语义：
 *  - 阶段 1（ESM 导入态）：以浏览器 ESM 加载 dist/client.js，全局无 require、
 *    无 module、无 exports、无 window.require；window.__ModuleLoader__.load(def)
 *    仅登记 def，绝不立即执行 def.factory。
 *  - 阶段 2（宿主 materialize 态）：宿主随后调用 def.factory(hostRequire)，
 *    将仅认 11 个 seed word 与已登记包的 hostRequire 作为形参注入。
 *  - 任何 './' 相对路径或未登记模块的同步 require 必抛，错误文案照抄宿主原文
 *    "missed the module table"。
 */
'use strict';

// 11 个 seed word（与 scripts/build-client.cjs 的 SEED_WORDS 一致）
const SEED_WORDS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/agent-client-store',
  '@deepseek-ai/agent-client-ui-slots',
  '@deepseek-ai/agent-client-ui-primitives',
  '@deepseek-ai/agent-client-ui-dockkit'
];

const HOST_RELATIVE_ERROR = "missed the module table";

// 延迟捕获 Node 的真实 require，避免本文件被打包进 web bundle（它只供 tests 使用）。
const realRequire = eval('require');
const vm = realRequire('vm');

/**
 * 创建一个忠实宿主 makeRequire。
 * @param {object} opts
 *   - seedValues: {id: value} 覆盖 seed word 的返回值（如 react 用测试桩）
 *   - packages:   {id: value|factory} 已登记的包 id
 */
function makeHostRequire(opts = {}) {
  const seedValues = Object.assign({}, opts.seedValues || {});
  const packages = Object.assign({}, opts.packages || {});
  const requested = [];
  const missing = [];

  function hostRequire(id) {
    requested.push(id);
    if (typeof id === 'string' && (id.startsWith('./') || id.startsWith('../'))) {
      const err = new Error(`Cannot find module '${id}': ${HOST_RELATIVE_ERROR}`);
      err.code = 'MODULE_TABLE_MISS';
      missing.push({ id, error: err });
      throw err;
    }
    if (Object.prototype.hasOwnProperty.call(seedValues, id)) return seedValues[id];
    if (SEED_WORDS.includes(id)) {
      // 未显式提供 seed 值时，尝试 Node 真实加载（react 等 devDependency 在仓库内存在）
      try { return realRequire(id); } catch (_) { return null; }
    }
    if (Object.prototype.hasOwnProperty.call(packages, id)) {
      const v = packages[id];
      return typeof v === 'function' ? v(hostRequire) : v;
    }
    const err = new Error(`Cannot find module '${id}': ${HOST_RELATIVE_ERROR}`);
    err.code = 'MODULE_TABLE_MISS';
    return (() => { throw err; })();
  }

  hostRequire.requested = requested;
  hostRequire.missing = missing;
  return hostRequire;
}

function createMemoryLocalStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
}

/**
 * 构造忠实模拟浏览器 ESM 启动环境的 VM 沙箱：
 * 严禁注入 require / module / exports / window.require。
 */
function createWebBootSandbox(opts = {}) {
  for (const forbidden of ['require', 'module', 'exports']) {
    if (Object.prototype.hasOwnProperty.call(opts, forbidden)) {
      throw new Error(`[host-require-stub] 浏览器 ESM 沙箱严禁注入 ${forbidden}`);
    }
  }
  const registered = [];
  const consoleErrors = [];
  const localStorageStub = opts.localStorage || createMemoryLocalStorage();
  const deferLoader = opts.deferLoader === true;

  // v2.5.42 A：deferLoader 场景下 setTimeout 改为可控队列，使"有界重试"路径可被测试驱动；
  // 默认仍是 no-op，既有用例行为完全不变。
  const timerQueue = [];
  let timerSeq = 0;
  function queueTimeout(fn) {
    const handle = { id: ++timerSeq, fn, cancelled: false };
    timerQueue.push(handle);
    return handle;
  }
  function queueClearTimeout(handle) {
    if (handle && typeof handle === 'object') handle.cancelled = true;
  }
  function flushTimers(maxSteps = 500) {
    let n = 0;
    while (timerQueue.length && n < maxSteps) {
      const t = timerQueue.shift();
      n++;
      if (!t.cancelled) t.fn();
    }
    return n;
  }

  const windowObj = Object.assign(deferLoader ? {} : {
    __ModuleLoader__: {
      load(def) {
        registered.push(def);
      }
    }
  }, {
    localStorage: localStorageStub,
    addEventListener() {},
    removeEventListener() {}
  }, opts.windowExtras || {});
  delete windowObj.require;

  const sandbox = {
    console: opts.console || {
      log() {},
      warn() {},
      error(...args) { consoleErrors.push(args); }
    },
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    setTimeout: deferLoader ? queueTimeout : () => ({ unref() {} }),
    clearTimeout: deferLoader ? queueClearTimeout : () => {},
    localStorage: localStorageStub,
    window: windowObj
  };

  if (opts.document !== undefined) {
    sandbox.document = opts.document;
  }

  const omitBuffer = opts.omitBuffer === true ||
    (Object.prototype.hasOwnProperty.call(opts, 'Buffer') && opts.Buffer === undefined);
  if (!omitBuffer) {
    sandbox.Buffer = Object.prototype.hasOwnProperty.call(opts, 'Buffer') ? opts.Buffer : Buffer;
  }

  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  return {
    sandbox,
    windowObj,
    registered,
    consoleErrors,
    localStorage: localStorageStub,
    deferLoader,
    timerQueue,
    flushTimers
  };
}

/**
 * 二阶段浏览器 ESM 产物加载器：
 *  - 阶段 1：在无 require / module / exports / window.require 的沙箱求值 bundle；
 *  - 阶段 2：在阶段 1 成功后显式调用 def.factory(hostRequire)。
 */
function runWebBootBundle(code, hostRequire, options = {}) {
  const ctx = createWebBootSandbox(options);
  vm.runInNewContext(code, ctx.sandbox, { filename: options.filename || 'dist/client.js' });

  if (typeof options.afterStage1 === 'function') {
    options.afterStage1(ctx);
  }

  const plugins = [];
  for (const def of ctx.registered) {
    if (def && typeof def.factory === 'function') {
      plugins.push(def.factory(hostRequire));
    }
  }

  return {
    ...ctx,
    plugins,
    plugin: plugins[0] || null
  };
}

module.exports = {
  SEED_WORDS,
  HOST_RELATIVE_ERROR,
  makeHostRequire,
  createWebBootSandbox,
  runWebBootBundle
};
