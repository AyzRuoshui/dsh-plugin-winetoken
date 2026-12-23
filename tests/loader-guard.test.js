// -*- coding: utf-8 -*-
// v2.5.71 全量打包：loader/产物防护回归测试。
// 生产路径 = 打包表查表（同步命中 ./update-client.js），
// 宿主 require 只认 seed；相对 require 一律抛 missed the module table。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CLIENT_PATH = path.resolve(__dirname, '..', 'src', 'client.js');
const SRC_DIR = path.resolve(__dirname, '..', 'src');
const DIST_CLIENT = path.resolve(__dirname, '..', 'dist', 'client.js');
const realRequire = require;
const { makeHostRequire, HOST_RELATIVE_ERROR } = require('./helpers/host-require-stub.cjs');

const EXPECTED_SIBLINGS = ['./update-client.js'];

function makeStatefulTestReact() {
  const slots = [];
  let cursor = 0;
  return {
    beginRender() { cursor = 0; },
    createContext(defaultVal) { return { Provider: 'MockProvider', _defaultValue: defaultVal }; },
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } };
    },
    useState(init) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = typeof init === 'function' ? init() : init;
      return [slots[idx], (u) => { slots[idx] = typeof u === 'function' ? u(slots[idx]) : u; }];
    },
    useRef(init) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = { current: init };
      return slots[idx];
    },
    useEffect() { cursor++; },
    useMemo(fn) { cursor++; return fn(); },
    useCallback(fn) { cursor++; return fn; },
    useContext() { return {}; }
  };
}

// 构造打包表（真实 src 模块）；overrides 可令某模块缺失/替身。
function makeBundledTable({ overrides = {} } = {}) {
  const table = {};
  for (const id of EXPECTED_SIBLINGS) {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) {
      if (overrides[id] === '__THROW__') continue;
      table[id] = overrides[id];
    } else {
      table[id] = realRequire(path.join(SRC_DIR, id));
    }
  }
  return table;
}

function loadClientInVm({ bundled, factoryRequire, windowObj, hasGlobalRequire = false, globalRequire = null } = {}) {
  const code = fs.readFileSync(CLIENT_PATH, 'utf8');
  const mod = { exports: {} };
  const errors = [];
  const sandbox = {
    module: mod, exports: mod.exports,
    console: { log() {}, warn() {}, error(...args) { errors.push(args); } },
    setInterval: () => ({ unref() {} }), clearInterval: () => {},
    setTimeout: () => ({ unref() {} }), clearTimeout: () => {},
    Buffer
  };
  if (bundled) sandbox.__WINETOKEN_BUNDLED_SIBLINGS__ = bundled;
  if (hasGlobalRequire) sandbox.require = globalRequire;
  if (windowObj !== undefined) sandbox.window = windowObj;
  // v2.5.19：忠实宿主装载流程——factory 由 __ModuleLoader__.load 注册后，宿主在装载
  // 阶段用注入的 require 执行它（与 noload-factory.test.js 的 harness 同款）。
  // 旧 harness 收下 factoryRequire 却从不执行 factory，宿主 require 根本进不了
  // ensureSiblingModules 的兜底链，loadSiblingModule 因此返回 error:null，报出无后缀
  // 原文案——这是"测试场景与新架构不符"，不是实现缺陷。
  // 只在显式注入 factoryRequire 时补建 __ModuleLoader__ 并执行 factory：
  // 无 require 场景（用例 3）保持原样，仍走"完全没有任何 require 可用"的原文案语义。
  if (typeof factoryRequire === 'function') {
    let win = sandbox.window;
    if (!win || typeof win !== 'object') {
      win = {};
      sandbox.window = win;
    }
    if (!win.__ModuleLoader__) {
      win.__ModuleLoader__ = {
        load(def) {
          if (def && typeof def.factory === 'function') def.factory(factoryRequire);
        }
      };
    }
  }
  vm.runInNewContext(code, sandbox, { filename: CLIENT_PATH });
  return { exports: mod.exports, sandbox, errors };
}

// 用例 1：仅 seed require + 打包表（无 window.require）时兄弟全命中。
test('LoaderGuard - 仅 seed require + 打包表时 ./update-client.js 命中可用', () => {
  const bundled = makeBundledTable();
  const hostReq = makeHostRequire({ seedValues: { react: makeStatefulTestReact() } });
  const { exports } = loadClientInVm({ bundled, factoryRequire: hostReq });

  for (const modId of EXPECTED_SIBLINGS) {
    assert.ok(exports.WT_SIBLING_REGISTRY[modId] != null, `打包表应命中 ${modId}`);
  }
  assert.equal(typeof exports.WT_SIBLING_REGISTRY['./update-client.js'].compare, 'function');
  assert.equal(typeof exports.WT_SIBLING_REGISTRY['./update-client.js'].shouldPrompt, 'function');
});

// 用例 2：require 与 window.require 都没有、打包表也没有时模块为 null 且不抛异常。
test('LoaderGuard - 无打包表无 require 时模块为 null 且不抛异常', () => {
  const clientNoWin = loadClientInVm({ windowObj: undefined });
  const clientNoWinRes = clientNoWin.exports.loadSiblingModule('./update-client.js', { primaryRequire: null, windowObj: null });
  assert.equal(clientNoWinRes.mod, null);
  assert.equal(clientNoWinRes.error, null);
  assert.equal(clientNoWin.exports.resolveNodeRequire({ primaryRequire: null, windowObj: {} }), null);

  const clientEmptyWin = loadClientInVm({ windowObj: {} });
  assert.equal(clientEmptyWin.exports.loadSiblingModule('./update-client.js', { primaryRequire: null, windowObj: {} }).mod, null);
});

// 用例 3：加载异常时保留真实错误，且打包表命中优先于宿主报错。
test('LoaderGuard - 打包表缺失时记录真实原因，命中时即便宿主报错也可用', () => {
  const bundled = makeBundledTable({ overrides: { './update-client.js': '__THROW__' } });
  const hostReq = makeHostRequire({ seedValues: { react: makeStatefulTestReact() } });
  const clientFail = loadClientInVm({ bundled, factoryRequire: hostReq });
  const result = clientFail.exports.loadSiblingModules(hostReq, { force: true });
  const err = result.errors.get('./update-client.js');
  assert.ok(err instanceof Error);
  assert.match(err.message, new RegExp(HOST_RELATIVE_ERROR.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const clientOk = loadClientInVm({
    bundled: makeBundledTable(),
    factoryRequire: makeHostRequire({ seedValues: { react: makeStatefulTestReact() } }),
    windowObj: {}
  });
  assert.ok(clientOk.exports.WT_SIBLING_REGISTRY['./update-client.js']);
});

// 用例 4：静态审计 —— 源码与产物中不再有裸相对 require('./...')
test('LoaderGuard - 静态审计: client.js（及产物）中无裸 require("./...")', () => {
  const raw = fs.readFileSync(CLIENT_PATH, 'utf8');
  const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const bareRelativeMatches = codeOnly.match(/(?:^|[^\w.])require\s*\(\s*['"]\.\//gm) || [];
  assert.deepEqual(bareRelativeMatches, [], 'client.js 不应再包含裸 require("./...") 调用');

  if (fs.existsSync(DIST_CLIENT)) {
    const distRaw = fs.readFileSync(DIST_CLIENT, 'utf8');
    const matches = distRaw.match(/require\s*\(\s*['"]\.\/[^'"]+['"]\s*\)/g) || [];
    assert.deepEqual(matches, [], 'dist/client.js 不应残留相对 require');
  } else {
    console.log('[skip] dist/client.js 不存在，产物静态审计跳过（下游构建后执行）');
  }
});
