// -*- coding: utf-8 -*-
/**
 * 2026-12-27 DSH 0.3.0-rc.5 / 0.4.0-rc.1 适配与遗留瑕疵清理回归测试（零网络、零模型调用）。
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SEED_WORDS } = require('../scripts/build-client.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('D04-01 package.json 顶层 engines.dsh 对齐 DSH plugin-compatibility 读取路径', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.engines && pkg.engines.dsh, '>=0.2.2-rc.2 <0.5.0-0');
  assert.equal(pkg.dsh && pkg.dsh.engines && pkg.dsh.engines.dsh, pkg.engines.dsh);
  assert.deepStrictEqual(
    pkg.dsh.client.inject,
    ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-api-remotes']
  );
});

test('D04-02 SEED_WORDS 使用新版 @deepseek-ai/dsh-client-* 包名', () => {
  for (const word of SEED_WORDS) {
    assert.equal(word.startsWith('@deepseek-ai/agent-client-'), false, `残留旧包名: ${word}`);
  }
  for (const expected of [
    '@deepseek-ai/dsh-client-store',
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-client-ui-primitives',
    '@deepseek-ai/dsh-client-ui-dockkit'
  ]) {
    assert.ok(SEED_WORDS.includes(expected), `缺少新版 seed 包名: ${expected}`);
  }
});

test('D04-03 sync.js User-Agent 不再硬编码 2.1.8 且改为动态版本号', () => {
  const src = read('src/sync.js');
  assert.equal(src.includes('WineToken-DSH-Plugin/2.1.8'), false);
  assert.match(src, /WineToken-DSH-Plugin\/'\s*\+\s*PLUGIN_VERSION/);
});

test('D04-04 tool.js 生图与视频工具兜底错误前缀各自准确', () => {
  const src = read('src/tool.js');
  const imgIdx = src.indexOf("name: 'winetoken_generate_image'");
  const vidIdx = src.indexOf("name: 'winetoken_generate_video'");
  const taskIdx = src.indexOf("name: 'winetoken_get_video_task'");
  assert.ok(imgIdx > 0 && vidIdx > imgIdx && taskIdx > vidIdx);
  const imgBlock = src.slice(imgIdx, vidIdx);
  const vidBlock = src.slice(vidIdx, taskIdx);
  assert.ok(imgBlock.includes('AI 绘图失败:'), '生图工具必须保留 AI 绘图失败 前缀');
  assert.ok(vidBlock.includes('AI 视频生成失败:'), '视频工具必须使用 AI 视频生成失败 前缀');
  assert.equal(vidBlock.includes('AI 绘图失败:'), false, '视频工具不应误写 AI 绘图失败');
});

test('D04-05 源码满足 DSH 0.4.0-rc.1 Cordis/React 19 静态兼容红线', () => {
  const srcFiles = fs.readdirSync(path.join(ROOT, 'src'))
    .filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
    .map((f) => ({ f, text: read(path.join('src', f)) }));

  for (const { f, text } of srcFiles) {
    assert.doesNotMatch(
      text,
      /\bctx\.(?:on|once)\([^,\n]+,[^,\n]+,\s*(?:true|false)\s*\)/,
      `${f} 不得向 ctx.on/once 传布尔简写第三参数（0.4.0 EventOptions 破坏性变更）`
    );
    assert.doesNotMatch(
      text,
      /\bctx\.timer\b/,
      `${f} 不得读取旧 ctx.timer（0.4.0-alpha.2 已改为 std:timer）`
    );
    assert.doesNotMatch(
      text,
      /\bReactDOM\.render\b|\bfindDOMNode\b|\bunmountComponentAtNode\b|@deepseek-ai\/dsh-agent-tool-presentation/,
      `${f} 不得使用 React 19 或 0.4.0 已移除 API`
    );
  }
});

test('D04-06 双树本次适配文件逐字节一致', () => {
  const sibling = path.join(
    ROOT,
    '..',
    path.basename(ROOT) === 'dsh-winetoken' ? 'dsh-winetoken-public' : 'dsh-winetoken'
  );
  if (!fs.existsSync(sibling)) return;
  for (const rel of [
    'package.json',
    'README.md',
    'scripts/build-client.cjs',
    'scripts/release.cjs',
    'src/host-compat.js',
    'src/client.js',
    'src/sync.js',
    'src/tool.js',
    'dist/client.js',
    'tests/discount-v2554-20261213.test.js',
    'tests/dsh03-phasea-compat.test.js',
    'tests/dsh04-adapt-20261227.test.js'
  ]) {
    const a = path.join(ROOT, rel);
    const b = path.join(sibling, rel);
    assert.ok(fs.existsSync(b), `缺少对照文件: ${b}`);
    assert.equal(sha256(a), sha256(b), `${rel} 双树必须逐字节一致`);
  }
});
