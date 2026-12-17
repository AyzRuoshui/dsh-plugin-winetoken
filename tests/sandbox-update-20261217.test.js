// -*- coding: utf-8 -*-
/**
 * v2.5.68 宿主沙箱适配测试（U1-U20）
 * 0.3.x 渲染端禁 fs：检测走渲染端 GitHub fetch（validateRemoteRelease），
 * 命令走 settings.mutate 写 providers.winetoken.updateCommand，由 Node 侧
 * update-bridge.consumeSettingsCommand 消费。本文件锁死纯函数契约。
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const UC = require(path.join(ROOT, 'src', 'update-client.js'));
const UB = require(path.join(ROOT, 'src', 'update-bridge.js'));

test('U1 validateRemoteRelease 合法 release 归一化', () => {
  const rel = UC.validateRemoteRelease({
    tag_name: 'v2.5.68',
    html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.68',
    body: '# 标题\n```code```\n**要点** <tag> 正文'
  }, 'AyzRuoshui', 'dsh-plugin-winetoken');
  assert.ok(rel);
  assert.strictEqual(rel.latestVersion, '2.5.68');
  assert.strictEqual(rel.tagName, 'v2.5.68');
  assert.ok(rel.releaseNotes.includes('要点'));
  assert.ok(!rel.releaseNotes.includes('#'));
  assert.ok(!rel.releaseNotes.includes('```'));
});

test('U2 validateRemoteRelease 拒绝异仓 tag（BeefTV 类）', () => {
  assert.strictEqual(UC.validateRemoteRelease({
    tag_name: 'beeftv-plugin-winetoken-v1.0.0',
    html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/beeftv-plugin-winetoken-v1.0.0'
  }, 'AyzRuoshui', 'dsh-plugin-winetoken'), null);
  assert.strictEqual(UC.validateRemoteRelease({
    tag_name: 'v2.5.68',
    html_url: 'https://evil.example/releases/tag/v2.5.68'
  }, 'AyzRuoshui', 'dsh-plugin-winetoken'), null);
  assert.strictEqual(UC.validateRemoteRelease(null, 'AyzRuoshui', 'dsh-plugin-winetoken'), null);
});

test('U3 createSettingsCommandOps 产出 providers.winetoken.updateCommand op', () => {
  const ops = UC.createSettingsCommandOps('2.5.68', 'nonce-1', 123);
  assert.strictEqual(ops.length, 1);
  assert.strictEqual(ops[0].op, 'set');
  assert.deepStrictEqual(ops[0].path, ['providers', 'winetoken', 'updateCommand']);
  assert.strictEqual(ops[0].value.action, 'install');
  assert.strictEqual(ops[0].value.version, '2.5.68');
  assert.strictEqual(ops[0].value.nonce, 'nonce-1');
  assert.strictEqual(ops[0].value.ts, 123);
});

test('U4 shouldPrompt 接受 fetch 通道状态对象（channel 字段不影响判定）', () => {
  const st = { hasUpdate: true, latestVersion: '2.5.68', channel: 'web-fetch' };
  assert.strictEqual(UC.shouldPrompt(st, { ignoredVersion: null, snoozedUntil: 0 }, 1000), true);
  assert.strictEqual(UC.shouldPrompt(st, { ignoredVersion: '2.5.68', snoozedUntil: 0 }, 1000), false);
  assert.strictEqual(UC.shouldPrompt(st, { ignoredVersion: '2.5.67', snoozedUntil: 0 }, 1000), true);
  assert.strictEqual(UC.shouldPrompt(st, { ignoredVersion: null, snoozedUntil: 5000 }, 1000), false);
});

// ---- update-bridge：patch 文本解析 ----

test('U5 readUpdateCommandFromPatchText 解析单行 JSON 形态', () => {
  const content = [
    '# >>> winetoken-managed:start (mode=full-entry) >>>',
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      winetoken:',
    '        displayName: "WineToken"',
    '        baseURL: https://www.winetoken.asia/v1',
    '        updateCommand: {"action":"install","version":"2.5.68","ts":1,"nonce":"abc"}',
    '        models:',
    '          - id: gpt-6.3-astra',
    '# <<< winetoken-managed:end <<<'
  ].join('\n');
  const r = UB.readUpdateCommandFromPatchText(content);
  assert.ok(r.found);
  assert.strictEqual(r.command.version, '2.5.68');
  assert.strictEqual(r.command.nonce, 'abc');
});

test('U6 readUpdateCommandFromPatchText 无命令/坏 JSON 安全返回', () => {
  const noCmd = '      winetoken:\n        displayName: "x"\n        models:\n          - id: a';
  const r1 = UB.readUpdateCommandFromPatchText(noCmd);
  assert.strictEqual(r1.found, false);
  const bad = '      winetoken:\n        updateCommand: {not json}\n        models: []';
  const r2 = UB.readUpdateCommandFromPatchText(bad);
  assert.ok(r2.found);
  assert.strictEqual(r2.command, null);
});

test('U7 consumeSettingsCommand 幂等：同 nonce 二次调用拒绝', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-ubridge-'));
  try {
    const storages = path.join(home, '.dsh', 'storages');
    fs.mkdirSync(storages, { recursive: true });
    const opts = { home, storageDir: storages };
    // 状态文件：hasUpdate=true latest=2.5.68
    fs.writeFileSync(path.join(storages, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: true, currentVersion: '2.5.67', latestVersion: '2.5.68', tagName: 'v2.5.68'
    }));
    const ctx = stubCtxWithCommand({ action: 'install', version: '2.5.68', nonce: 'n-1', ts: 1 });
    const r1 = await UB.consumeSettingsCommand(ctx, opts);
    assert.strictEqual(r1.consumed, true);
    // 安装走真实下载：离线/被墙环境下失败也必须 ok:false 且不炸；本机网络下可能成功。
    // 幂等关键断言在第二次调用。
    assert.ok(typeof r1.ok === 'boolean', `installUpdate 应返回布尔 ok，实际 ${JSON.stringify(r1)}`);
    // 第二次同 nonce：already-consumed
    const r2 = await UB.consumeSettingsCommand(ctx, opts);
    assert.strictEqual(r2.consumed, undefined);
    assert.strictEqual(r2.reason, 'already-consumed');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('U8 consumeSettingsCommand 拒绝 stale 命令（版本与状态不一致）', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-ubridge-'));
  try {
    const storages = path.join(home, '.dsh', 'storages');
    fs.mkdirSync(storages, { recursive: true });
    const opts = { home, storageDir: storages };
    fs.writeFileSync(path.join(storages, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: true, currentVersion: '2.5.67', latestVersion: '2.5.68'
    }));
    const ctx = stubCtxWithCommand({ action: 'install', version: '2.5.60', nonce: 'n-2', ts: 1 });
    const r = await UB.consumeSettingsCommand(ctx, opts);
    assert.strictEqual(r.consumed, undefined);
    assert.strictEqual(r.reason, 'stale-command');
    // nonce 已记录，重复调用 now already-consumed
    const r2 = await UB.consumeSettingsCommand(ctx, opts);
    assert.strictEqual(r2.reason, 'already-consumed');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('U9 consumeSettingsCommand 拒绝非法 action/版本', async () => {
  const ctx1 = stubCtxWithCommand({ action: 'uninstall', version: '2.5.68', nonce: 'n-3' });
  const r1 = await UB.consumeSettingsCommand(ctx1, { home: os.tmpdir(), storageDir: path.join(os.tmpdir(), 'wt-none-' + Date.now()) });
  assert.strictEqual(r1.reason, 'invalid-action');
  const ctx2 = stubCtxWithCommand({ action: 'install', version: 'v2.5.68', nonce: 'n-4' });
  const r2 = await UB.consumeSettingsCommand(ctx2, { home: os.tmpdir(), storageDir: path.join(os.tmpdir(), 'wt-none-' + Date.now()) });
  assert.strictEqual(r2.reason, 'invalid-command');
});

test('U10 readUpdateCommand 走 patch 文本回退（configEditor 缺失时）', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-ubridge-'));
  try {
    const profile = path.join(home, '.dsh', 'profiles', 'desktop');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'cordis.patch.yml'), [
      '  config:',
      '    providers:',
      '      winetoken:',
      '        displayName: "x"',
      '        updateCommand: {"action":"install","version":"2.5.68","nonce":"p-1"}',
      '        models: []'
    ].join('\n'));
    const r = UB.readUpdateCommand(null, path.join(profile, 'cordis.patch.yml'));
    assert.ok(r.found);
    assert.strictEqual(r.source, 'patch');
    assert.strictEqual(r.command.nonce, 'p-1');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('U11 clearUpdateCommand 无 configEditor 时安全返回 false', async () => {
  const r = await UB.clearUpdateCommand(null);
  assert.strictEqual(r, false);
  const r2 = await UB.clearUpdateCommand({ get: () => undefined });
  assert.strictEqual(r2, false);
});

// ---- 宿主侧装配契约 ----

test('U12 index.js 挂载了 settings 命令消费（三处钩子）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'index.js'), 'utf8');
  const hits = (src.match(/consumeSettingsCommand/g) || []).length;
  assert.ok(hits >= 3, `index.js 应有 >=3 处 consumeSettingsCommand 钩子，实际 ${hits}`);
  assert.ok(src.includes("require('./update-bridge.js')"));
});

test('U13 client.js 含双通道桥（fetch 检测 + requestUpdate 命令）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(src.includes('validateRemoteRelease'));
  assert.ok(src.includes('releases/latest'));
  assert.ok(src.includes('requestUpdate'));
  assert.ok(src.includes('updateCommand'));
  assert.ok(src.includes('fileBridgeAlive'));
});

test('U14 build-client 注入 __WINETOKEN_CLIENT_VERSION__ define', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'build-client.cjs'), 'utf8');
  assert.ok(src.includes('__WINETOKEN_CLIENT_VERSION__'));
  const dist = fs.readFileSync(path.join(ROOT, 'dist', 'client.js'), 'utf8');
  assert.ok(dist.includes('"2.5.68"'), 'dist 应含构建期注入的版本字面量');
});

// ---- stub ----

function stubCtxWithCommand(command) {
  return {
    get(id) {
      if (id !== 'configEditor') return undefined;
      return {
        entries() {
          return [{ options: { id: 'llm-pi-ai' }, config: { providers: { winetoken: { updateCommand: command } } } }];
        },
        edit() { return Promise.resolve(true); }
      };
    }
  };
}
