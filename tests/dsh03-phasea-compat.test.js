// -*- coding: utf-8 -*-
/**
 * DSH 0.3.0-rc.1 Phase A 保命适配回归测试
 *
 * 覆盖：
 *  1. detectHostMode 特性探测优先 / 版本兜底 / fail-soft
 *  2. systemPrompt 付费铁律注入与工具注册解耦（H3 资金红线）
 *  3. 付费工具服务端二次硬校验（0.3.x confirmed 闸门；0.2.x 不回归）
 *  4. 模型条目 PiAiModelProfile 形状归一
 *  5. 前端 ModuleLoader / 插槽 / Key 兜底静态契约
 *  6. engines 止血上界（Phase A 未真机验收前不得放行 0.3.0-rc.1）
 *
 * 证据等级见 F:\小秋的临时文件夹\dsh03-phasea-20261213.md。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  detectHostMode,
  isV03Version,
  injectSystemPromptSection,
  enforcePaidToolGuard,
  normalizeModelProfile,
  combineDisposers,
  PAID_TOOL_NAMES,
  V03_MODEL_FIELDS
} = require('../src/host-compat.js');
const { buildManifestModels } = require('../src/sync.js');
const { registerWineTokenTools } = require('../src/tool.js');

const ROOT = path.join(__dirname, '..');

// ---------- 1. 宿主形态探测 ----------

test('D03-01 detectHostMode: 0.2.x 形状 → legacy 且 fail-soft', () => {
  const legacyCtx = {
    systemPrompt: { section() {} },
    tools: { register() {} },
    get(name) { return name === 'configEditor' ? { entries() {}, edit() {} } : null; }
  };
  const r = detectHostMode(legacyCtx);
  assert.equal(r.mode, 'legacy');
  assert.equal(r.reason, 'legacy-shape');
  assert.equal(r.evidence.systemPromptSection, true);
  assert.equal(r.evidence.toolsSetRoot, false);
  assert.equal(r.evidence.configEditor, true);

  // 缺失服务/探测抛错都不能阻断插件加载
  assert.equal(detectHostMode(undefined).mode, 'legacy');
  const throwing = { get() { throw new Error('no service'); } };
  assert.equal(detectHostMode(throwing).mode, 'legacy');
});

test('D03-02 detectHostMode: 0.3.x 形状（setRoot/getSectionOrder/deepseekAuth）→ v03，特性优先', () => {
  const v03Ctx = {
    systemPrompt: { section() {}, getSectionOrder() { return 850; } },
    tools: { register() {}, setRoot() {} },
    deepseekAuth: { authorize() {} },
    app: { version: '0.2.99' } // 版本故意写成 0.2.x，验证形状优先于版本
  };
  const r = detectHostMode(v03Ctx);
  assert.equal(r.mode, 'v03');
  assert.equal(r.reason, 'shape');
  assert.equal(r.evidence.version, '0.2.99');
});

test('D03-03 detectHostMode: 无新形状时版本仅作兜底', () => {
  const r = detectHostMode({ app: { version: '0.3.0-rc.1' } });
  assert.equal(r.mode, 'v03');
  assert.equal(r.reason, 'version-fallback');
  assert.equal(isV03Version('0.2.2-rc.5'), false);
  assert.equal(isV03Version('0.3.0-rc.1'), true);
  assert.equal(isV03Version('1.0.0'), true);
});

// ---------- 2. systemPrompt 双保险 ----------

test('D03-04 injectSystemPromptSection: v03 下发 interpolate:false，legacy 不带该字段', () => {
  const seen = [];
  const ctx = { systemPrompt: { section(s) { seen.push(s); return () => {}; } } };
  injectSystemPromptSection(ctx, { mode: 'v03' }, () => '铁律正文');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].name, 'tool:winetoken_creative');
  assert.equal(seen[0].order, 850);
  assert.equal(seen[0].interpolate, false);

  seen.length = 0;
  injectSystemPromptSection(ctx, { mode: 'legacy' }, () => '铁律正文');
  assert.equal(seen[0].interpolate, undefined);
});

test('D03-05 H3 核心：工具注册失败时付费铁律仍被注入', () => {
  const sections = [];
  const ctx = {
    systemPrompt: { section(s) { sections.push(s); return () => {}; } },
    tools: {
      register() { throw new Error('0.3.0 registry rejected tool'); }
    }
  };
  assert.doesNotThrow(() => registerWineTokenTools(ctx));
  assert.equal(sections.length, 1, '工具全部注册失败也不能丢掉付费铁律 section');
  assert.match(sections[0].text(), /二阶段确认/);
});

test('D03-06 延迟注入（ctx.inject）路径同样注入铁律且只注入一次', () => {
  const sections = [];
  const registered = [];
  const ctx = {
    systemPrompt: { section(s) { sections.push(s); return () => {}; } },
    inject(deps, cb) {
      assert.deepEqual(deps, ['tools']);
      cb({ tools: { register(t) { registered.push(t.name); return () => {}; } } });
    }
  };
  registerWineTokenTools(ctx);
  assert.equal(sections.length, 1);
  assert.ok(registered.includes('winetoken_generate_image'));
  assert.ok(registered.includes('winetoken_generate_video'));
});

// ---------- 3. 付费工具服务端硬校验 ----------

test('D03-07 H3 双保险：0.3.x 未确认付费调用被服务端拦下，legacy 行为不变', () => {
  for (const name of PAID_TOOL_NAMES) {
    const blocked = enforcePaidToolGuard({ toolName: name, args: {}, detected: { mode: 'v03' } });
    assert.equal(blocked.ok, false, `${name} 未确认必须被拦`);
    assert.equal(blocked.status, 'needs_confirmation');
    const allowed = enforcePaidToolGuard({ toolName: name, args: { confirmed: true }, detected: { mode: 'v03' } });
    assert.equal(allowed.ok, true, `${name} 确认后应放行`);
    // 0.2.x 不引入 confirmed 要求
    assert.equal(enforcePaidToolGuard({ toolName: name, args: {}, detected: { mode: 'legacy' } }).ok, true);
  }
  // 只读/不扣费工具不受闸门影响
  assert.equal(enforcePaidToolGuard({ toolName: 'winetoken_list_dir', args: {}, detected: { mode: 'v03' } }).ok, true);
  assert.equal(enforcePaidToolGuard({ toolName: 'winetoken_get_video_task', args: {}, detected: { mode: 'v03' } }).ok, true);
});

test('D03-08 生图 count 物理限制在所有版本生效', () => {
  const bad = enforcePaidToolGuard({
    toolName: 'winetoken_generate_image',
    args: { count: 4, confirmed: true },
    detected: { mode: 'legacy' }
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 'asset_guard');
});

// ---------- 4. 模型 schema 归一 ----------

test('D03-09 normalizeModelProfile: strict 模式仅保留 0.3.x PiAiModelProfile 字段', () => {
  const model = {
    id: 'hy4.1-flash', name: 'Hy4.1 Flash', desc: '扩展描述', contextWindow: 1048576,
    maxTokens: 65536, input: ['text', 'image', 'audio'], reasoningEfforts: { high: 'high' }
  };
  const strict = normalizeModelProfile(model, { strict: true });
  assert.deepEqual(Object.keys(strict).sort(), [...V03_MODEL_FIELDS].filter(k => k in strict).sort());
  assert.equal(strict.desc, undefined);
  assert.deepEqual(strict.input, ['text', 'image']);

  const loose = normalizeModelProfile(model, { strict: false });
  assert.equal(loose.desc, '扩展描述', 'legacy 必须原样保留扩展字段');
  assert.equal(normalizeModelProfile(null, { strict: true }), null);
});

test('D03-10 buildManifestModels 输出字段与 0.3.x schema 同名（无需改 cordis.patch.yml）', () => {
  const models = buildManifestModels([
    { id: 'hy4', name: 'Hy4', vision: true, reasoning: true, enabled: true,
      contextWindow: 1048576, maxTokens: 65536 }
  ]);
  assert.equal(models.length, 1);
  for (const key of Object.keys(models[0])) {
    assert.ok(V03_MODEL_FIELDS.includes(key), `未知字段 ${key} 会被 0.3.x 严格校验拒绝`);
  }
  assert.deepEqual(models[0].input, ['text', 'image']);
  assert.ok(models[0].reasoningEfforts);
});

test('D03-11 combineDisposers 幂等且吞掉单个 disposer 异常', () => {
  let n = 0;
  const d = combineDisposers([() => { n++; }, () => { throw new Error('x'); }, null]);
  d(); d();
  assert.equal(n, 1);
});

// ---------- 5. 前端最小可用静态契约 ----------

test('D03-12 client.js 保留 ModuleLoader load({id,factory}) 签名并具备异步拒绝兜底', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.match(src, /loader\.load\(\{[\s\S]*?id:\s*'@winetoken\/dsh-plugin-winetoken'/);
  assert.match(src, /factory\(require\)/);
  assert.match(src, /__wtLoadResult\.catch/, '0.3.x load() 若返回 Promise 必须 catch');
});

test('D03-13 client.js 底栏插槽隔离 + Key 本地兜底静态契约', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(src.includes("'conversation.composer.dock'"), '插槽 conversation.composer.dock 必须保留');
  for (const removed of ['sidebar.panellist', 'winetoken-studio', 'winetoken-canvas']) {
    assert.ok(!src.includes(`'${removed}'`), `已移除的 ${removed} 不应再出现在 client.js`);
  }
  assert.match(src, /safeSlotInject/, '逐槽 try/catch 隔离');
  assert.match(src, /KEY_FALLBACK_STORE/, 'Key 本地兜底');
  assert.match(src, /localOnly:\s*true/, '本地兜底必须显式标记 localOnly，不得冒充宿主已收到');
});

// ---------- 6. engines 止血门禁 ----------

test('D03-14 顶层 engines.dsh（及 dsh.engines.dsh）放行 0.2.2-rc.2~0.4.x（<0.5.0-0）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const range = pkg.engines && pkg.engines.dsh;
  assert.equal(range, '>=0.2.2-rc.2 <0.5.0-0');
  assert.equal(pkg.dsh.engines.dsh, range);
  // <0.5.0-0 放行 0.2.2-rc.x、0.3.x、0.4.x（含 prerelease），挡 0.5.0 起未知版本
  assert.equal(satisfiesSimple(range, '0.2.2-rc.2'), true);
  assert.equal(satisfiesSimple(range, '0.2.2-rc.5'), true);
  assert.equal(satisfiesSimple(range, '0.3.0-rc.2'), true);
  assert.equal(satisfiesSimple(range, '0.3.0-rc.5'), true);
  assert.equal(satisfiesSimple(range, '0.3.0'), true);
  assert.equal(satisfiesSimple(range, '0.4.0-rc.1'), true);
  assert.equal(satisfiesSimple(range, '0.4.0'), true);
  assert.equal(satisfiesSimple(range, '0.5.0-alpha.1'), false);
  assert.equal(satisfiesSimple(range, '0.5.0'), false);
});

/** 仅覆盖本项目用到的 `>=a <b` 语义的最小 SemVer 比较器（含 prerelease 排序）。 */
function satisfiesSimple(range, version) {
  const parts = range.trim().split(/\s+/);
  let ok = true;
  for (const part of parts) {
    if (part.startsWith('>=')) ok = ok && cmpVer(version, part.slice(2)) >= 0;
    else if (part.startsWith('<')) ok = ok && cmpVer(version, part.slice(1)) < 0;
  }
  return ok;
}
function cmpVer(a, b) {
  const pa = parseVer(a);
  const pb = parseVer(b);
  for (const k of ['major', 'minor', 'patch']) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1;
  }
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre) return 1; // 正式版 > prerelease
  if (!pb.pre) return -1;
  const sa = pa.pre.split('.');
  const sb = pb.pre.split('.');
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
    const x = sa[i];
    const y = sb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) > Number(y) ? 1 : -1;
    if (nx) return -1; // 数字标识符优先级低于非数字
    if (ny) return 1;
    return x > y ? 1 : -1;
  }
  return 0;
}
function parseVer(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v);
  if (!m) throw new Error(`bad version: ${v}`);
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' };
}
