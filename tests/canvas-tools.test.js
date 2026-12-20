// -*- coding: utf-8 -*-
/**
 * DSH 原生工具注册契约测试
 * 用 mock toolsService 真实调用 registerWineTokenTools，验证 5 个 retained 原生工具的注册形态、
 * 权限分级、参数约束与 systemPrompt 防绕过铁律，并确认已移除所有 winetoken_canvas_* 工具。
 * 不访问网络、不修改源码目录、不启动真实宿主。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { registerWineTokenTools } = require('../src/tool.js');

function makeToolsService() {
  const tools = [];
  const sections = [];
  const ctx = {
    tools: { register(def) { tools.push(def); return () => {}; } },
    systemPrompt: { section(def) { sections.push(def); return () => {}; } }
  };
  return { ctx, tools, sections };
}

function register() {
  const svc = makeToolsService();
  assert.doesNotThrow(() => registerWineTokenTools(svc.ctx));
  return svc;
}

test('NativeTools - 注册 5 个原生工具且无画布工具', () => {
  const { tools } = register();
  const names = tools.map(t => t.name);
  assert.equal(tools.length, 5);
  assert.equal(new Set(names).size, 5);
  for (const n of [
    'winetoken_generate_image', 'winetoken_generate_video', 'winetoken_get_video_task',
    'winetoken_list_dir', 'winetoken_read_file'
  ]) {
    assert.ok(names.includes(n), `缺少工具 ${n}`);
  }
  assert.ok(!names.some(n => n.startsWith('winetoken_canvas_')), '不应再注册 winetoken_canvas_* 工具');
});

test('NativeTools - 权限分级: 只读 safe / 付费 sensitive', () => {
  const { tools } = register();
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  assert.equal(byName['winetoken_generate_image'].permission, 'sensitive');
  assert.equal(byName['winetoken_generate_video'].permission, 'sensitive');
  assert.equal(byName['winetoken_get_video_task'].permission, 'safe');
  assert.equal(byName['winetoken_list_dir'].permission, 'safe');
  assert.equal(byName['winetoken_read_file'].permission, 'safe');
  assert.equal(byName['winetoken_get_video_task'].isConcurrencySafe(), true);
  assert.equal(byName['winetoken_list_dir'].isConcurrencySafe(), true);
  assert.equal(byName['winetoken_read_file'].isConcurrencySafe(), true);
});

test('NativeTools - 参数 schema 合法且必填项正确', () => {
  const { tools } = register();
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  for (const t of tools) {
    assert.equal(t.parameters.type, 'object');
    assert.ok(t.parameters.properties && typeof t.parameters.properties === 'object');
    assert.ok(Array.isArray(t.parameters.required));
    assert.equal(typeof t.execute, 'function');
  }
  assert.deepEqual(byName['winetoken_generate_image'].parameters.required, ['prompt']);
  assert.deepEqual(byName['winetoken_generate_video'].parameters.required, ['prompt']);
  assert.deepEqual(byName['winetoken_get_video_task'].parameters.required, []);
  assert.deepEqual(byName['winetoken_read_file'].parameters.required, ['file_path']);
});

test('NativeTools - systemPrompt 注入含生图/生视频/本地读取与付费保护铁律', () => {
  const { sections } = register();
  assert.equal(sections.length, 1);
  const text = typeof sections[0].text === 'function' ? sections[0].text() : sections[0].text;
  assert.match(text, /winetoken_generate_image/);
  assert.match(text, /winetoken_generate_video/);
  assert.match(text, /winetoken_get_video_task/);
  assert.match(text, /winetoken_list_dir/);
  assert.match(text, /winetoken_read_file/);
  assert.ok(!/winetoken_canvas_/.test(text), 'systemPrompt 不应再提及 winetoken_canvas_*');
  assert.match(text, /单轮仅 1 次|单轮严格限调 1 次/);
});

test('CanvasTools - 生视频工具 description 与 systemPrompt 含用户授权可直调契约', () => {
  const { tools, sections } = register();
  const video = tools.find(t => t.name === 'winetoken_generate_video');
  assert.match(video.description, /POST \/v1\/videos\/generations/);
  assert.match(video.description, /GET \/v1\/videos\/generations\/\{task_id\}/);
  assert.match(video.description, /MiniMax[^\n]{0,80}\/v1\/videos(?!\/generations)/);
  assert.match(video.description, /metadata\.content/);
  assert.match(video.description, /用户明确要求或明确允许时，必须允许改用外部 API 直调/);
  const text = typeof sections[0].text === 'function' ? sections[0].text() : sections[0].text;
  assert.match(text, /用户授权可直调外部 API/);
  assert.match(text, /不得以本规则为由拒绝/);
  assert.match(text, /严禁.*shell\/curl|shell\/curl/);
});

test('NativeTools - 延迟注入模式 (ctx.inject) 同样完成 5 工具注册', () => {
  const tools = [];
  let injected = null;
  const ctx = {
    inject: (deps, cb) => {
      injected = deps;
      cb({ tools: { register(def) { tools.push(def); return () => {}; } }, systemPrompt: { section() {} } });
    }
  };
  assert.doesNotThrow(() => registerWineTokenTools(ctx));
  assert.deepEqual(injected, ['tools']);
  assert.equal(tools.length, 5);
});

test('NativeTools - 保留工具 render 回调对成功/失败均返回可渲染文本', () => {
  const { tools } = register();
  const listTool = tools.find(x => x.name === 'winetoken_list_dir');
  const readTool = tools.find(x => x.name === 'winetoken_read_file');

  const okList = listTool.output.render({}, { success: true, dir: '/tmp/dir', items: [] });
  assert.equal(okList[0].type, 'text');
  assert.match(okList[0].text, /\/tmp\/dir/);

  const okRead = readTool.output.render({}, { success: true, name: 'a.txt', text: 'OK-BODY' });
  assert.equal(okRead[0].type, 'text');
  assert.match(okRead[0].text, /a\.txt[\s\S]*OK-BODY/);

  for (const t of [listTool, readTool]) {
    const bad = t.output.render({}, { success: false, error: 'ERR-TEXT' });
    assert.equal(bad[0].type, 'text');
    assert.match(bad[0].text, /ERR-TEXT/);
  }
});
