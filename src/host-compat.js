'use strict';

/**
 * DSH 0.2.x / 0.3.x / 0.4.0-rc.1 多版本兼容适配层（Phase A 保命）
 *
 * 设计原则（见 dsh03-adapt-plan-20261213.md §3）：
 *   1. 特性探测优先，版本判断仅兜底；
 *   2. 所有探测/适配函数对缺失服务必须 fail-soft，绝不抛错阻断插件加载；
 *   3. 0.2.x 走 legacy 分支，行为与历史版本完全一致；
 *   4. 不硬编码 `app.version >= '0.3.0'` 分支，rc.2/GA 再变时只依赖形状即可继续工作。
 *
 * 证据等级见交付报告 dsh03-phasea-20261213.md；本文件只实现机械可行写法。
 */

/** 触发服务端硬校验的付费工具名（H3 资金红线兜底）。 */
const PAID_TOOL_NAMES = Object.freeze(new Set([
  'winetoken_generate_image',
  'winetoken_generate_video'
]));

/** 0.3.0-rc.x / 0.4.0-rc.1 `@deepseek-ai/dsh-llm-pi-ai` PiAiModelProfile 允许的字段（2026-12-27 已对照 0.4.0-rc.1 源码复核一致）。 */
const V03_MODEL_FIELDS = Object.freeze([
  'id', 'name', 'contextWindow', 'maxTokens', 'input', 'reasoningEfforts', 'compat'
]);

/**
 * 探测宿主形态。返回值只读，各适配模块只消费 mode/evidence。
 * @param {object} ctx Cordis Context（可能为 undefined）
 * @returns {{mode:'legacy'|'v03', reason:string, evidence:object}}
 */
function detectHostMode(ctx) {
  const evidence = {
    systemPromptSection: false,
    systemPromptGetSectionOrder: false,
    toolsRegister: false,
    toolsSetRoot: false,
    configEditor: false,
    deepseekAuth: false,
    version: null
  };
  try {
    evidence.systemPromptSection = !!(ctx && ctx.systemPrompt && typeof ctx.systemPrompt.section === 'function');
    // getSectionOrder 是 0.3.0 新增的“按来源”section 定位 API（dsh-system-prompt/src/index.ts）。
    evidence.systemPromptGetSectionOrder = !!(ctx && ctx.systemPrompt && typeof ctx.systemPrompt.getSectionOrder === 'function');
    evidence.toolsRegister = !!(ctx && ctx.tools && typeof ctx.tools.register === 'function');
    // setRoot 是 0.3.0 Native/PTC 可组合注册表的选择器（dsh-tools/src/index.ts）。
    evidence.toolsSetRoot = !!(ctx && ctx.tools && typeof ctx.tools.setRoot === 'function');
    evidence.configEditor = !!(ctx && typeof ctx.get === 'function' && ctx.get('configEditor'));
    evidence.deepseekAuth = !!(ctx && ctx.deepseekAuth);
  } catch (_) {
    // fail-soft：探测失败一律按 legacy 处理，保持 0.2.x 行为。
  }
  try {
    const app = ctx && (ctx.app || (typeof ctx.get === 'function' ? ctx.get('app') : null));
    if (app && typeof app.version === 'string') evidence.version = app.version;
  } catch (_) {}

  const shapeV03 = evidence.toolsSetRoot || evidence.systemPromptGetSectionOrder || evidence.deepseekAuth;
  const versionV03 = isV03Version(evidence.version);
  return {
    mode: (shapeV03 || versionV03) ? 'v03' : 'legacy',
    reason: shapeV03 ? 'shape' : (versionV03 ? 'version-fallback' : 'legacy-shape'),
    evidence
  };
}

/** 版本字符串兜底判断（仅日志与兜底，不作主分流依据）。 */
function isV03Version(version) {
  if (typeof version !== 'string') return false;
  const match = /^(\d+)\.(\d+)\./.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 0 || (major === 0 && minor >= 3);
}

/**
 * 统一注入付费铁律 systemPrompt section。
 *
 * Phase A 关键点（H3）：旧实现把 section 注入写在 registerHandler 内部，
 * 一旦 0.3.0 工具注册路径失败，铁律就完全丢失。此处独立成函数，
 * 由 registerWineTokenTools 无条件调用，与工具注册成败解耦。
 *
 * @param {object} ctx
 * @param {{mode:string}} detected detectHostMode 结果
 * @param {string|Function} text 铁律正文
 * @returns {() => void} disposer（即使注入失败也返回空函数）
 */
function injectSystemPromptSection(ctx, detected, text) {
  const noop = () => {};
  try {
    if (!ctx || !ctx.systemPrompt || typeof ctx.systemPrompt.section !== 'function') return noop;
    const section = {
      name: 'tool:winetoken_creative',
      order: 850,
      text
    };
    // 0.3.0 的 section() 会对 {{variable}} 做严格插值；铁律是字面文本，
    // 显式 interpolate:false 保证原样送达，避免被宿主插值器改写。
    if (detected && detected.mode === 'v03') section.interpolate = false;
    const dispose = ctx.systemPrompt.section(section);
    return typeof dispose === 'function' ? dispose : noop;
  } catch (err) {
    if (typeof console !== 'undefined' && console.warn) {
      try { console.warn('[WineToken host-compat] systemPrompt 注入失败:', err && err.message); } catch (_) {}
    }
    return noop;
  }
}

/**
 * 付费工具服务端二次硬校验（H3 双保险的第二条）。
 *
 * 0.3.0 若 systemPrompt 未真正进入上下文，模型仍可能误调付费工具；
 * 该闸门在工具 execute 入口兜底，未确认不发包。legacy 分支保持历史行为，
 * 只对 count 做既有物理限制，不新增 confirmed 要求，避免 0.2.x 回归。
 *
 * @returns {{ok:true}|{ok:false,status:string,error:string}}
 */
function enforcePaidToolGuard(options) {
  const { toolName, args = {}, detected } = options || {};
  const mode = detected && detected.mode ? detected.mode : 'legacy';
  if (!PAID_TOOL_NAMES.has(toolName)) return { ok: true };

  // 所有版本：生图单次只能 1 张（与 tool.js 既有 count=1 物理约束一致）。
  if (toolName === 'winetoken_generate_image') {
    const count = Number(args.count);
    if (Number.isFinite(count) && count !== 1) {
      return {
        ok: false,
        status: 'asset_guard',
        error: '为保护您的资产，生图单次只能生成 1 张；请把 count 固定为 1，逐轮按需生成。'
      };
    }
  }

  // 0.3.x：提示词层可能因宿主改造失效，服务端硬闸门兜底。
  if (mode === 'v03' && args.confirmed !== true) {
    return {
      ok: false,
      status: 'needs_confirmation',
      error: '该操作会扣除真实资产，属于付费调用。请先把画面构思展示给用户并获得明确授权（如“确认生成/同意制作”），随后在工具参数中传入 confirmed:true 重试；未确认前不会发起任何付费请求。'
    };
  }
  return { ok: true };
}

/**
 * 将模型条目归一到 0.3.0 PiAiModelProfile 形状。
 * strict=false（legacy）原样保留 desc 等扩展字段；strict=true（v03）剔除未知字段，
 * 避免 schemastery 严格校验拒绝整个 provider。
 *
 * @param {object} model
 * @param {{strict?:boolean}} options
 * @returns {object|null}
 */
function normalizeModelProfile(model, options) {
  if (!model || typeof model !== 'object' || typeof model.id !== 'string' || !model.id) return null;
  const strict = !!(options && options.strict);
  if (!strict) return { ...model };

  const out = {};
  for (const key of V03_MODEL_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(model, key)) out[key] = model[key];
  }
  if (typeof out.name !== 'string' || !out.name) out.name = out.id;
  if (Array.isArray(out.input)) out.input = out.input.filter(x => x === 'text' || x === 'image');
  return out;
}

/** 组合多个 disposer 为单个幂等 disposer。 */
function combineDisposers(disposers) {
  const list = Array.isArray(disposers) ? disposers.filter(fn => typeof fn === 'function') : [];
  let called = false;
  return () => {
    if (called) return;
    called = true;
    for (const fn of list) {
      try { fn(); } catch (_) {}
    }
  };
}

module.exports = {
  PAID_TOOL_NAMES,
  V03_MODEL_FIELDS,
  detectHostMode,
  isV03Version,
  injectSystemPromptSection,
  enforcePaidToolGuard,
  normalizeModelProfile,
  combineDisposers
};
