// -*- coding: utf-8 -*-
// v2.5.71 全量打包：无模块加载器 / 忠实宿主 makeRequire 下的 sibling 加载回归测试。
// 生产路径 = 构建期把兄弟模块打进 globalThis.__WINETOKEN_BUNDLED_SIBLINGS__，
// 运行时同步查表；宿主 require 只认 seed，相对 require 必抛 missed the module table。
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

const EXPECTED_SIBLINGS = [
  './update-client.js'
];

function makeTestReact() {
  const slots = [];
  let cursor = 0;
  const React = {
    beginRender() { cursor = 0; },
    createContext(defaultVal) {
      return { Provider: 'MockProvider', _defaultValue: defaultVal };
    },
    createElement(type, props, ...children) {
      return {
        type,
        props: {
          ...(props || {}),
          children: children.length <= 1 ? children[0] : children
        }
      };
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
    useCallback(fn) { cursor++; return fn(); },
    useContext() { return {}; }
  };
  return React;
}

// 真实加载 11 兄弟 + reactflow + xyflow，构造"打包表"（模拟构建期内联模块对象）。
// 测试进程有真实 require，故可直接加载 src 模块；vm 沙箱内的 client.js 只查这张表，
// 不依赖任何 ./ 相对 require。
function makeBundledTable({ overrides = {} } = {}) {
  const table = {};
  for (const id of EXPECTED_SIBLINGS) {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) {
      if (overrides[id] === '__THROW__') continue; // 模拟该模块未打进表（缺失）
      table[id] = overrides[id];
    } else {
      table[id] = realRequire(path.join(SRC_DIR, id));
    }
  }
  return table;
}

function loadClientInVm({ bundled, factoryRequire, collect = [], consoleErrors = [] } = {}) {
  const code = fs.readFileSync(CLIENT_PATH, 'utf8');
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    console: {
      log() {}, warn() {},
      error(...args) { consoleErrors.push(args); }
    },
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    setTimeout: () => ({ unref() {} }),
    clearTimeout: () => {},
    Buffer
  };
  if (bundled) sandbox.__WINETOKEN_BUNDLED_SIBLINGS__ = bundled;
  const windowObj = {
    __ModuleLoader__: {
      load(def) {
        collect.push(def);
        if (factoryRequire) def.factory(factoryRequire);
      }
    }
  };
  sandbox.window = windowObj;
  vm.runInNewContext(code, sandbox, { filename: CLIENT_PATH });
  return { exports: mod.exports, sandbox, windowObj };
}

// 用例 1【硬性必测】：无全局 require、无 window.require，仅 factory 注入 seed require + 打包表，
// 兄弟模块 ./update-client.js 从打包表命中并可用（生产路径）。
test('noload-factory - 仅 factory seed require + 打包表时 ./update-client.js 命中可用', () => {
  const bundled = makeBundledTable();
  const hostReq = makeHostRequire({ seedValues: { react: makeTestReact() } });
  const regs = [];
  const { exports } = loadClientInVm({ bundled, factoryRequire: hostReq, collect: regs });

  assert.ok(regs.length === 1 && typeof regs[0].factory === 'function', 'ModuleLoader.load 应注册一个带 factory 的定义');

  const registry = exports.WT_SIBLING_REGISTRY;
  assert.ok(registry, '应导出 WT_SIBLING_REGISTRY');
  for (const id of EXPECTED_SIBLINGS) {
    assert.ok(registry[id] != null, `注册表应含 ${id}`);
  }

  assert.equal(exports.ensureSiblingModules(hostReq), true, 'ensureSiblingModules 应返回 true');
  assert.equal(typeof registry['./update-client.js'].compare, 'function', 'update-client.compare 应可用');
  assert.equal(typeof registry['./update-client.js'].shouldPrompt, 'function', 'update-client.shouldPrompt 应可用');

  // 忠实宿主：相对 require 必抛宿主原文错误
  assert.throws(() => hostReq('./update-client.js'), new RegExp(HOST_RELATIVE_ERROR));
});

test('noload-factory - 打包表缺 sibling 且宿主报错时捕获原因且不崩溃', () => {
  const bundled = makeBundledTable({ overrides: { './update-client.js': '__THROW__' } });
  const hostReq = makeHostRequire({ seedValues: { react: makeTestReact() } });
  const { exports } = loadClientInVm({ bundled, factoryRequire: hostReq });

  const result = exports.loadSiblingModules(hostReq, { force: true });
  assert.equal(result.ready, false);
  assert.equal(result.errors.get('./update-client.js') instanceof Error, true);
  assert.match(result.errors.get('./update-client.js').message, new RegExp(HOST_RELATIVE_ERROR));
});

// 用例 3：幂等 —— 连续两次 ensureSiblingModules 不重复实例化 sibling 引用
test('noload-factory - 连续两次 ensureSiblingModules 引用保持幂等', () => {
  const bundled = makeBundledTable();
  const hostReq = makeHostRequire({ seedValues: { react: makeTestReact() } });
  const { exports } = loadClientInVm({ bundled, factoryRequire: hostReq });

  assert.equal(exports.ensureSiblingModules(hostReq), true, '首次 ensureSiblingModules 应成功');
  const registry = exports.WT_SIBLING_REGISTRY;
  const firstMod = registry['./update-client.js'];
  assert.ok(firstMod, '注册表应含 ./update-client.js');

  assert.equal(exports.ensureSiblingModules(hostReq), true, '第二次 ensureSiblingModules 应成功');
  assert.strictEqual(registry['./update-client.js'], firstMod, '连续调用 ensureSiblingModules 引用应保持不变');
});

// 用例 4：静态审计 —— 源码与产物中未引入裸相对 require('./...')
test('noload-factory - 静态审计: client.js 无裸 require("./...")，产物存在时亦无残留', () => {
  const raw = fs.readFileSync(CLIENT_PATH, 'utf8');
  const codeOnly = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const bareRelativeMatches = codeOnly.match(/(?:^|[^\w.])require\s*\(\s*['"]\.\//gm) || [];
  assert.deepEqual(bareRelativeMatches, [], 'client.js 不应包含裸 require("./...")');

  if (fs.existsSync(DIST_CLIENT)) {
    const distRaw = fs.readFileSync(DIST_CLIENT, 'utf8');
    const matches = distRaw.match(/require\s*\(\s*['"]\.\/[^'"]+['"]\s*\)/g) || [];
    assert.deepEqual(matches, [], 'dist/client.js 不应残留相对 require');
  } else {
    console.log('[skip] dist/client.js 不存在，产物静态审计跳过（下游构建后执行）');
  }
});
