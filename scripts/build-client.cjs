// -*- coding: utf-8 -*-
/**
 * v2.5.67 精简打包：把 client.js + update-client.js
 * 打成单个自包含 IIFE 产物 dist/client.js，运行时相对 require 与裸 require 双归零。
 *
 * 关键设计（方案 C）：
 *  - bundle:true, format:'iife', platform:'browser', target:'es2020'
 *  - define: { 'process.env.NODE_ENV': '"production"' }
 *  - hostSeedBridgePlugin 替代 external: SEED_WORDS：全部 11 个宿主 seed 走虚拟模块
 *    winetoken-host-seed:<id>，经 globalThis.__WINETOKEN_HOST_REQUIRE__ 懒取用，产物零裸 require
 *  - builtinStubPlugin：fs/path/os/child_process/electron 重定向至空 stub
 *  - failClosedResolveGuardPlugin：fail-closed 解析门禁，拦截任何意外 external 或非法裸包
 *  - 构建后内置静态词法自检（0 相对 require、0 裸 require、seed 目标全 ∈ 白名单）
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const ROOT_DIR = path.join(__dirname, '..');
const PKG_VERSION = (() => {
  try { return String(require(path.join(ROOT_DIR, 'package.json')).version || ''); } catch (_) { return ''; }
})();
const ENTRY_FILE = path.join(ROOT_DIR, 'src', 'client.bundle.entry.js');
const OUT_DIR = path.join(ROOT_DIR, 'dist');
const OUT_FILE = path.join(OUT_DIR, 'client.js');
const STUB_FILE = path.join(ROOT_DIR, 'src', 'vendor', 'node-builtin-stub.cjs');
const SEED_NAMESPACE = 'winetoken-host-seed';

// 宿主 seed word 白名单（11 个）；这些由宿主 factory(require) 注入，不打包进产物。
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

const SEED_WORD_SET = new Set(SEED_WORDS);

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SEED_FILTER = new RegExp(`^(?:${SEED_WORDS.map(escapeRegExp).join('|')})$`);

// Node / Electron 内置模块兜底重定向插件：onResolve 把这些模块在 bundle 期替换为
// 空 stub（fs/path/os -> memfs-shim；child_process/electron -> try/catch 自然降级）。
const builtinStubPlugin = {
  name: 'winetoken-builtin-stub',
  setup(buildCtx) {
    buildCtx.onResolve({ filter: /^(fs|path|os|child_process|electron)$/ }, () => ({
      path: STUB_FILE,
      namespace: 'file'
    }));
  }
};

// Seed 桥接插件：把 ESM import / 外层 CJS require 对 11 个 SEED_WORDS 的引用
// 路由到虚拟模块 winetoken-host-seed:<id>，运行时由 factory(require) 写入的
// globalThis.__WINETOKEN_HOST_REQUIRE__ 懒解析，彻底消除产物内顶层/外层裸 require。
const hostSeedBridgePlugin = {
  name: 'winetoken-host-seed-bridge',
  setup(buildCtx) {
    buildCtx.onResolve({ filter: SEED_FILTER }, (args) => {
      if (!SEED_WORD_SET.has(args.path)) {
        return {
          errors: [{ text: `[build-client] Unexpected non-seed resolve: ${args.path}` }]
        };
      }
      return { path: args.path, namespace: SEED_NAMESPACE };
    });

    buildCtx.onLoad({ filter: /.*/, namespace: SEED_NAMESPACE }, (args) => {
      const id = args.path;
      if (!SEED_WORD_SET.has(id)) {
        return {
          errors: [{ text: `[build-client] Unexpected non-seed load: ${id}` }]
        };
      }
      const errMsg = `[WineToken] Seed module ${JSON.stringify(id)} requested before host factory(require) initialization`;
      return {
        contents: [
          "var req = (typeof globalThis !== 'undefined' && globalThis) ? globalThis.__WINETOKEN_HOST_REQUIRE__ : null;",
          "if (typeof req !== 'function') {",
          `  throw new Error(${JSON.stringify(errMsg)});`,
          '}',
          `module.exports = req(${JSON.stringify(id)});`
        ].join('\n'),
        loader: 'js'
      };
    });
  }
};

// Fail-closed 兜底防泄漏门禁：除入口、本地相对路径、node_modules、builtinStubPlugin、
// hostSeedBridgePlugin 外，任何意外 external 或未解析的裸包名直接中止构建。
const failClosedResolveGuardPlugin = {
  name: 'winetoken-fail-closed-resolve-guard',
  setup(buildCtx) {
    buildCtx.onResolve({ filter: /.*/ }, async (args) => {
      if (args.pluginData && args.pluginData.__wtGuardChecked) return null;
      if (args.kind === 'entry-point') return null;
      if (args.namespace === SEED_NAMESPACE) return null;

      const isRelative = args.path.startsWith('./') || args.path.startsWith('../');
      const isAbs = path.isAbsolute(args.path);
      const res = await buildCtx.resolve(args.path, {
        importer: args.importer,
        namespace: args.namespace,
        resolveDir: args.resolveDir,
        kind: args.kind,
        with: args.with,
        pluginData: { ...(args.pluginData || {}), __wtGuardChecked: true }
      });
      if (res.errors && res.errors.length > 0) {
        return {
          errors: [
            { text: `[build-client] Fail-closed: unresolved specifier "${args.path}" from "${args.importer}"` },
            ...res.errors
          ]
        };
      }
      if (res.external) {
        return {
          errors: [{
            text: `[build-client] Fail-closed: unexpected external specifier "${args.path}" from "${args.importer}"`
          }]
        };
      }
      if (!isRelative && !isAbs) {
        const normPath = (res.path || '').replace(/\\/g, '/');
        if (!normPath.includes('/node_modules/')) {
          return {
            errors: [{
              text: `[build-client] Fail-closed: bare specifier "${args.path}" resolved outside node_modules (${res.path}) from "${args.importer}"`
            }]
          };
        }
      }
      return null;
    });
  }
};

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'instanceof', 'typeof', 'void',
  'delete', 'await', 'yield', 'new', 'else', 'do', 'of'
]);

/**
 * 轻量 JS 词法扫描器：准确跳过注释、单/双引号字符串、模板字面量与正则字面量，
 * 输出代码 token 流用于产物静态审计。
 */
function tokenizeJsCode(code) {
  const tokens = [];
  const n = code.length;
  let i = 0;
  let line = 1;
  let braceDepth = 0;
  const templateBraceStack = [];
  let lastSig = null;

  const canStartRegex = () => {
    if (!lastSig) return true;
    if (lastSig.type === 'punct') {
      return lastSig.value !== ')' && lastSig.value !== ']' && lastSig.value !== '++' && lastSig.value !== '--';
    }
    if (lastSig.type === 'ident') {
      return REGEX_PREV_KEYWORDS.has(lastSig.value);
    }
    return false;
  };

  const readTemplateSegment = (startLine) => {
    let raw = '';
    while (i < n) {
      const ch = code[i];
      if (ch === '\\') {
        raw += code.slice(i, i + 2);
        if (code[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (ch === '`') {
        i++;
        const tok = { type: 'template_end', value: raw, line: startLine };
        tokens.push(tok);
        lastSig = tok;
        return;
      }
      if (ch === '$' && code[i + 1] === '{') {
        i += 2;
        braceDepth++;
        templateBraceStack.push(braceDepth);
        const tok = { type: 'template_expr_start', value: raw, line: startLine };
        tokens.push(tok);
        lastSig = tok;
        return;
      }
      if (ch === '\n') line++;
      raw += ch;
      i++;
    }
  };

  while (i < n) {
    const ch = code[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
      continue;
    }
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '/' && canStartRegex()) {
      const startLine = line;
      i++;
      let inClass = false;
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          if (code[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']' && inClass) inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          while (i < n && /[a-z]/i.test(code[i])) i++;
          break;
        } else if (c === '\n') {
          line++;
          i++;
          break;
        }
        i++;
      }
      const tok = { type: 'regex', value: '//', line: startLine };
      tokens.push(tok);
      lastSig = tok;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      i++;
      let val = '';
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          const next = code[i + 1];
          if (next === '\n') line++;
          else if (next === 'n') val += '\n';
          else if (next === 'r') val += '\r';
          else if (next === 't') val += '\t';
          else if (next !== undefined) val += next;
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        if (c === '\n') line++;
        val += c;
        i++;
      }
      const tok = { type: 'string', value: val, quote, line: startLine };
      tokens.push(tok);
      lastSig = tok;
      continue;
    }
    if (ch === '`') {
      const startLine = line;
      i++;
      readTemplateSegment(startLine);
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$') {
      const start = i;
      const startLine = line;
      i++;
      while (i < n) {
        const c = code[i];
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$') {
          i++;
        } else {
          break;
        }
      }
      const tok = { type: 'ident', value: code.slice(start, i), line: startLine };
      tokens.push(tok);
      lastSig = tok;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && code[i + 1] >= '0' && code[i + 1] <= '9')) {
      const start = i;
      const startLine = line;
      const isHex = ch === '0' && (code[i + 1] === 'x' || code[i + 1] === 'X');
      i++;
      while (i < n && /[0-9a-fA-FxXoObBn._eE]/.test(code[i])) {
        if (!isHex && (code[i] === 'e' || code[i] === 'E') && (code[i + 1] === '+' || code[i + 1] === '-')) {
          i += 2;
          continue;
        }
        i++;
      }
      const tok = { type: 'number', value: code.slice(start, i), line: startLine };
      tokens.push(tok);
      lastSig = tok;
      continue;
    }
    if ((ch === '+' && code[i + 1] === '+') || (ch === '-' && code[i + 1] === '-')) {
      const tok = { type: 'punct', value: ch + ch, line };
      tokens.push(tok);
      lastSig = tok;
      i += 2;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      const tok = { type: 'punct', value: '{', line };
      tokens.push(tok);
      lastSig = tok;
      i++;
      continue;
    }
    if (ch === '}') {
      if (templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === braceDepth) {
        templateBraceStack.pop();
        braceDepth--;
        i++;
        readTemplateSegment(line);
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      const tok = { type: 'punct', value: '}', line };
      tokens.push(tok);
      lastSig = tok;
      i++;
      continue;
    }
    const tok = { type: 'punct', value: ch, line };
    tokens.push(tok);
    lastSig = tok;
    i++;
  }

  return tokens;
}

/**
 * 产物静态自检：
 *  - 0 处相对 require('./...') / require('../...')
 *  - 0 处游离自由变量 require(...) / unexpected require*(...)
 *  - 0 处 window.require(...) / globalThis.require(...) 直接调用及 globalThis.require 访问
 *  - 所有 seed 桥接虚拟模块内请求均为字面量且 ∈ SEED_WORDS
 *  - 无顶层 module.exports 泄漏（IIFE 封装）
 */
function auditBundleCode(code, seedWords = SEED_WORDS) {
  const seedSet = new Set(seedWords);
  const tokens = tokenizeJsCode(code);

  // 收集 esbuild 生成的内部 __commonJS wrapper（如 var require_client = __commonJS(...)）
  const commonJsWrappers = new Set();
  for (let i = 0; i + 4 < tokens.length; i++) {
    if (
      tokens[i].type === 'ident' &&
      tokens[i].value === 'var' &&
      tokens[i + 1].type === 'ident' &&
      /^require_/.test(tokens[i + 1].value) &&
      tokens[i + 2].value === '=' &&
      tokens[i + 3].type === 'ident' &&
      tokens[i + 3].value === '__commonJS' &&
      tokens[i + 4].value === '('
    ) {
      commonJsWrappers.add(tokens[i + 1].value);
    }
  }

  const relativeRequires = [];
  const bareRequires = [];
  const unexpectedRequireCalls = [];
  const globalRequireCalls = [];
  const globalThisRequireAccesses = [];
  const unguardedWindowRequireAccesses = [];
  const topLevelModuleExports = [];
  const seedBridgeTargets = [];
  const unexpectedSeeds = [];
  const dynamicSeedCalls = [];

  let braceDepth = 0;
  const factoryParamStack = [];
  const pendingFactoryOpenBraces = new Map();
  let activeSeedBlock = null;
  const pendingSeedBlocks = new Map();

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    // 识别 factory(reqParam) { 或 factory: function(reqParam) {
    if (tok.type === 'ident' && tok.value === 'factory') {
      if (
        tokens[i + 1]?.value === '(' &&
        tokens[i + 2]?.type === 'ident' &&
        tokens[i + 3]?.value === ')' &&
        tokens[i + 4]?.value === '{'
      ) {
        pendingFactoryOpenBraces.set(i + 4, tokens[i + 2].value);
      } else if (
        tokens[i + 1]?.value === ':' &&
        tokens[i + 2]?.type === 'ident' &&
        tokens[i + 2].value === 'function' &&
        tokens[i + 3]?.value === '(' &&
        tokens[i + 4]?.type === 'ident' &&
        tokens[i + 5]?.value === ')' &&
        tokens[i + 6]?.value === '{'
      ) {
        pendingFactoryOpenBraces.set(i + 6, tokens[i + 4].value);
      }
    }

    // 识别 winetoken-host-seed:<id>(exports, module2) { ... }
    if (
      tok.type === 'string' &&
      tok.value.startsWith(`${SEED_NAMESPACE}:`) &&
      tokens[i + 1]?.value === '('
    ) {
      let j = i + 2;
      while (j < tokens.length && tokens[j].value !== ')') j++;
      if (tokens[j]?.value === ')' && tokens[j + 1]?.value === '{') {
        pendingSeedBlocks.set(j + 1, tok.value.slice(SEED_NAMESPACE.length + 1));
      }
    }

    if (tok.value === '{') {
      braceDepth++;
      if (pendingFactoryOpenBraces.has(i)) {
        factoryParamStack.push({ paramName: pendingFactoryOpenBraces.get(i), openDepth: braceDepth });
        pendingFactoryOpenBraces.delete(i);
      }
      if (pendingSeedBlocks.has(i)) {
        activeSeedBlock = {
          seedKey: pendingSeedBlocks.get(i),
          openDepth: braceDepth,
          reqVarName: null
        };
        pendingSeedBlocks.delete(i);
      }
      continue;
    }

    if (tok.value === '}') {
      while (factoryParamStack.length > 0 && factoryParamStack[factoryParamStack.length - 1].openDepth === braceDepth) {
        factoryParamStack.pop();
      }
      if (activeSeedBlock && activeSeedBlock.openDepth === braceDepth) {
        activeSeedBlock = null;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }

    if (braceDepth === 0 && tok.type === 'ident' && tok.value === 'module' && next?.value === '.' && tokens[i + 2]?.value === 'exports') {
      topLevelModuleExports.push({ line: tok.line });
    }

    // 检查 window.require / globalThis.require / self.require
    if (
      tok.type === 'ident' &&
      (tok.value === 'window' || tok.value === 'globalThis' || tok.value === 'self') &&
      next?.value === '.' &&
      tokens[i + 2]?.type === 'ident' &&
      tokens[i + 2].value === 'require'
    ) {
      if (tokens[i + 3]?.value === '(') {
        globalRequireCalls.push({ expr: `${tok.value}.require(`, line: tok.line });
      }
      if (tok.value === 'globalThis') {
        globalThisRequireAccesses.push({ expr: 'globalThis.require', line: tok.line });
      } else if (tok.value === 'window' && prev?.value !== 'typeof') {
        let guarded = false;
        for (let k = Math.max(0, i - 20); k < i; k++) {
          if (
            tokens[k].value === 'typeof' &&
            tokens[k + 1]?.value === 'window' &&
            tokens[k + 2]?.value === '.' &&
            tokens[k + 3]?.value === 'require'
          ) {
            guarded = true;
            break;
          }
        }
        if (!guarded) {
          unguardedWindowRequireAccesses.push({ expr: 'window.require', line: tok.line });
        }
      }
    }

    // seed 虚拟模块内部桥接审计
    if (activeSeedBlock) {
      if (
        tok.type === 'ident' &&
        tok.value === '__WINETOKEN_HOST_REQUIRE__' &&
        prev?.value === '.'
      ) {
        for (let k = i - 1; k >= Math.max(0, i - 25); k--) {
          const isAssignEq =
            tokens[k].value === '=' &&
            tokens[k + 1]?.value !== '=' &&
            tokens[k - 1]?.value !== '=' &&
            tokens[k - 1]?.value !== '!' &&
            tokens[k - 1]?.value !== '<' &&
            tokens[k - 1]?.value !== '>';
          if (isAssignEq && tokens[k - 1]?.type === 'ident') {
            activeSeedBlock.reqVarName = tokens[k - 1].value;
            break;
          }
        }
      }
      if (
        activeSeedBlock.reqVarName &&
        tok.type === 'ident' &&
        tok.value === activeSeedBlock.reqVarName &&
        next?.value === '(' &&
        prev?.value !== '.'
      ) {
        const argTok = tokens[i + 2];
        const closeTok = tokens[i + 3];
        if (argTok?.type === 'string' && closeTok?.value === ')') {
          seedBridgeTargets.push(argTok.value);
          if (!seedSet.has(argTok.value) || argTok.value !== activeSeedBlock.seedKey) {
            unexpectedSeeds.push({ target: argTok.value, expected: activeSeedBlock.seedKey, line: tok.line });
          }
        } else {
          dynamicSeedCalls.push({ seedKey: activeSeedBlock.seedKey, line: tok.line });
        }
      }
    }

    // 审计所有 require* 调用点
    if (tok.type === 'ident' && /^require[\w$]*$/.test(tok.value) && next?.value === '(' && prev?.value !== '.') {
      const fnName = tok.value;
      const argTok = tokens[i + 2];
      const closeTok = tokens[i + 3];
      if (argTok?.type === 'string' && closeTok?.value === ')' && (argTok.value.startsWith('./') || argTok.value.startsWith('../'))) {
        relativeRequires.push({ fnName, id: argTok.value, line: tok.line });
      }

      const isBoundFactoryParam = factoryParamStack.some((entry) => entry.paramName === fnName);
      if (isBoundFactoryParam || commonJsWrappers.has(fnName)) {
        continue;
      }

      const argDesc = (argTok?.type === 'string' && closeTok?.value === ')') ? JSON.stringify(argTok.value) : '<dynamic>';
      if (fnName === 'require') {
        bareRequires.push({ expr: `require(${argDesc})`, arg: argTok?.type === 'string' ? argTok.value : null, line: tok.line });
      } else {
        unexpectedRequireCalls.push({ expr: `${fnName}(${argDesc})`, line: tok.line });
      }
    }
  }

  return {
    relativeRequires,
    bareRequires,
    unexpectedRequireCalls,
    globalRequireCalls,
    globalThisRequireAccesses,
    unguardedWindowRequireAccesses,
    topLevelModuleExports,
    seedBridgeTargets: Array.from(new Set(seedBridgeTargets)),
    unexpectedSeeds,
    dynamicSeedCalls
  };
}

function assertBundleAuditPasses(code, metafile = null) {
  const report = auditBundleCode(code, SEED_WORDS);
  const issues = [];
  if (report.relativeRequires.length > 0) {
    issues.push(`发现相对 require 残留: ${report.relativeRequires.map(x => `${x.fnName}(${x.id})@${x.line}`).join(', ')}`);
  }
  if (report.bareRequires.length > 0) {
    issues.push(`发现裸 require 调用: ${report.bareRequires.map(x => `${x.expr}@${x.line}`).join(', ')}`);
  }
  if (report.unexpectedRequireCalls.length > 0) {
    issues.push(`发现未知 require* 调用: ${report.unexpectedRequireCalls.map(x => `${x.expr}@${x.line}`).join(', ')}`);
  }
  if (report.globalRequireCalls.length > 0) {
    issues.push(`发现全局 window/globalThis.require 调用: ${report.globalRequireCalls.map(x => `${x.expr}@${x.line}`).join(', ')}`);
  }
  if (report.globalThisRequireAccesses.length > 0) {
    issues.push(`发现 globalThis.require 访问: ${report.globalThisRequireAccesses.map(x => `@${x.line}`).join(', ')}`);
  }
  if (report.unguardedWindowRequireAccesses.length > 0) {
    issues.push(`发现未受 typeof 保护的 window.require 访问: ${report.unguardedWindowRequireAccesses.map(x => `@${x.line}`).join(', ')}`);
  }
  if (report.topLevelModuleExports.length > 0) {
    issues.push(`发现顶层 module.exports（非 IIFE 封装）@${report.topLevelModuleExports.map(x => x.line).join(',')}`);
  }
  if (report.dynamicSeedCalls.length > 0) {
    issues.push(`发现动态 seed 桥接参数: ${report.dynamicSeedCalls.map(x => `${x.seedKey}@${x.line}`).join(', ')}`);
  }
  if (report.unexpectedSeeds.length > 0) {
    issues.push(`发现非白名单 seed 桥接目标: ${report.unexpectedSeeds.map(x => `${x.target}@${x.line}`).join(', ')}`);
  }
  if (metafile && metafile.outputs) {
    for (const out of Object.values(metafile.outputs)) {
      const extImps = (out.imports || []).filter(imp => imp.external);
      if (extImps.length > 0) {
        issues.push(`metafile 存在外部未内联 import: ${extImps.map(x => x.path).join(', ')}`);
      }
    }
    for (const key of Object.keys(metafile.inputs || {})) {
      if (key.startsWith(`${SEED_NAMESPACE}:`)) {
        const seedId = key.slice(SEED_NAMESPACE.length + 1);
        if (!SEED_WORD_SET.has(seedId)) {
          issues.push(`metafile 发现非白名单虚拟 seed: ${seedId}`);
        }
      }
    }
  }
  if (issues.length > 0) {
    throw new Error(`[build-client] 产物静态自检未通过:\n - ${issues.join('\n - ')}`);
  }
  return report;
}

async function build({ minify = false } = {}) {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  const result = await esbuild.build({
    entryPoints: [ENTRY_FILE],
    bundle: true,
    write: false,
    metafile: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify,
    define: { 'process.env.NODE_ENV': '"production"', '__WINETOKEN_CLIENT_VERSION__': JSON.stringify(PKG_VERSION) },
    loader: { '.css': 'text' },
    plugins: [builtinStubPlugin, hostSeedBridgePlugin, failClosedResolveGuardPlugin],
    logLevel: 'info',
    outfile: OUT_FILE
  });
  const outputFile = result.outputFiles && result.outputFiles[0];
  if (!outputFile) {
    throw new Error('[build-client] esbuild 未产出输出文件内容');
  }
  const code = outputFile.text;
  const auditReport = assertBundleAuditPasses(code, result.metafile);
  fs.writeFileSync(OUT_FILE, code, 'utf8');
  const stat = fs.statSync(OUT_FILE);
  console.log(`[build-client] Built bundle: ${OUT_FILE}`);
  console.log(`[build-client] Bundle size: ${(stat.size / 1024).toFixed(2)} KB`);
  console.log(`[build-client] Static audit OK: 0 bare require, 0 relative require, seeds=[${auditReport.seedBridgeTargets.join(', ')}]`);
  return OUT_FILE;
}

if (require.main === module) {
  const minify = process.argv.includes('--minify');
  build({ minify }).catch(err => {
    console.error('[build-client] Build failed:', err);
    process.exit(1);
  });
}

module.exports = {
  build,
  SEED_WORDS,
  SEED_NAMESPACE,
  OUT_FILE,
  builtinStubPlugin,
  hostSeedBridgePlugin,
  failClosedResolveGuardPlugin,
  tokenizeJsCode,
  auditBundleCode,
  assertBundleAuditPasses
};
