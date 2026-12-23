// -*- coding: utf-8 -*-
/**
 * v2.5.72 宿主沙箱适配测试（U1-U20）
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
    tag_name: 'v2.5.72',
    html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.72',
    body: '# 标题\n```code```\n**要点** <tag> 正文'
  }, 'AyzRuoshui', 'dsh-plugin-winetoken');
  assert.ok(rel);
  assert.strictEqual(rel.latestVersion, '2.5.72');
  assert.strictEqual(rel.tagName, 'v2.5.72');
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
    tag_name: 'v2.5.72',
    html_url: 'https://evil.example/releases/tag/v2.5.72'
  }, 'AyzRuoshui', 'dsh-plugin-winetoken'), null);
  assert.strictEqual(UC.validateRemoteRelease(null, 'AyzRuoshui', 'dsh-plugin-winetoken'), null);
});

test('U3 createSettingsCommandOps 产出 providers.winetoken.updateCommand op', () => {
  const ops = UC.createSettingsCommandOps('2.5.72', 'nonce-1', 123);
  assert.strictEqual(ops.length, 1);
  assert.strictEqual(ops[0].op, 'set');
  assert.deepStrictEqual(ops[0].path, ['providers', 'winetoken', 'updateCommand']);
  assert.strictEqual(ops[0].value.action, 'install');
  assert.strictEqual(ops[0].value.version, '2.5.72');
  assert.strictEqual(ops[0].value.nonce, 'nonce-1');
  assert.strictEqual(ops[0].value.ts, 123);
});

test('U4 shouldPrompt 接受 fetch 通道状态对象（channel 字段不影响判定）', () => {
  const st = { hasUpdate: true, latestVersion: '2.5.72', channel: 'web-fetch' };
  assert.strictEqual(UC.shouldPrompt(st, { ignoredVersion: null, snoozedUntil: 0 }, 1000), true);
  assert.strictEqual(UC.shouldPrompt(st, { ignoredVersion: '2.5.72', snoozedUntil: 0 }, 1000), false);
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
    '        updateCommand: {"action":"install","version":"2.5.72","ts":1,"nonce":"abc"}',
    '        models:',
    '          - id: gpt-6.3-astra',
    '# <<< winetoken-managed:end <<<'
  ].join('\n');
  const r = UB.readUpdateCommandFromPatchText(content);
  assert.ok(r.found);
  assert.strictEqual(r.command.version, '2.5.72');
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
    const storages = path.join(home, 'storages');
    const pluginRoot = path.join(home, 'plugin');
    fs.mkdirSync(storages, { recursive: true });
    fs.mkdirSync(pluginRoot, { recursive: true });
    // 注入临时 pluginRoot 与离线 fetchGet（https.get 签名），避免单测联网下载或触碰真实工作区
    const opts = {
      home,
      storageDir: storages,
      pluginRoot,
      fetchGet: () => {
        const listeners = {};
        const req = {
          on(ev, fn) { listeners[ev] = fn; return req; },
          destroy() {},
          end() {}
        };
        process.nextTick(() => {
          if (typeof listeners.error === 'function') listeners.error(new Error('offline-test'));
        });
        return req;
      }
    };
    // 状态文件：hasUpdate=true latest=2.5.72
    fs.writeFileSync(path.join(storages, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: true, currentVersion: '2.5.67', latestVersion: '2.5.72', tagName: 'v2.5.72'
    }));
    const ctx = stubCtxWithCommand({ action: 'install', version: '2.5.72', nonce: 'n-1', ts: 1 });
    const r1 = await UB.consumeSettingsCommand(ctx, opts);
    assert.strictEqual(r1.consumed, true);
    assert.strictEqual(r1.ok, false);
    assert.ok(fs.existsSync(path.join(storages, UB.LAST_NONCE_FILE)), 'lastNonce 应写入隔离 storageDir');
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
    const storages = path.join(home, 'storages');
    fs.mkdirSync(storages, { recursive: true });
    const opts = { home, storageDir: storages };
    fs.writeFileSync(path.join(storages, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: true, currentVersion: '2.5.67', latestVersion: '2.5.72'
    }));
    const ctx = stubCtxWithCommand({ action: 'install', version: '2.5.60', nonce: 'n-2', ts: 1 });
    const r = await UB.consumeSettingsCommand(ctx, Object.assign({}, opts, { autoCheck: false }));
    assert.strictEqual(r.consumed, undefined);
    assert.strictEqual(r.reason, 'stale-command');
    assert.strictEqual(UB.loadLastNonce(opts), 'n-2');
    // nonce 已记录，重复调用 now already-consumed
    const r2 = await UB.consumeSettingsCommand(ctx, Object.assign({}, opts, { autoCheck: false }));
    assert.strictEqual(r2.reason, 'already-consumed');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('U9 consumeSettingsCommand 拒绝非法 action/版本', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-ubridge-'));
  try {
    const opts = { home, storageDir: path.join(home, 'storages') };
    const ctx1 = stubCtxWithCommand({ action: 'uninstall', version: '2.5.72', nonce: 'n-3' });
    const r1 = await UB.consumeSettingsCommand(ctx1, opts);
    assert.strictEqual(r1.reason, 'invalid-action');
    const ctx2 = stubCtxWithCommand({ action: 'install', version: 'v2.5.72', nonce: 'n-4' });
    const r2 = await UB.consumeSettingsCommand(ctx2, opts);
    assert.strictEqual(r2.reason, 'invalid-command');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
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
      '        updateCommand: {"action":"install","version":"2.5.72","nonce":"p-1"}',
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
  assert.ok(dist.includes('"2.5.72"'), 'dist 应含构建期注入的版本字面量');
});

// ---- 2026-12-23 0.3.0-rc.5 弹窗空指针与异步命令回归锁 ----

test('U15 validateRemoteRelease 支持透传 currentVersion 并去掉前导 v', () => {
  const rel = UC.validateRemoteRelease({
    tag_name: 'v2.5.72',
    html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.72',
    body: 'notes'
  }, 'AyzRuoshui', 'dsh-plugin-winetoken', 'v2.5.69');
  assert.strictEqual(rel.currentVersion, '2.5.69');
  assert.strictEqual(rel.latestVersion, '2.5.72');
});

test('U16 readUpdateCommandFromPatchText 解析 YAML 多行缩进块映射（保留 nonce 冒号）', () => {
  const content = [
    '# >>> winetoken-managed:start (mode=full-entry) >>>',
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      winetoken:',
    '        displayName: "WineToken"',
    '        updateCommand:',
    '          action: install',
    '          version: "2.5.72"',
    '          ts: 1798030000',
    '          nonce: "1798030:abc123"',
    '        models:',
    '          - id: gpt-6.3-astra',
    '# <<< winetoken-managed:end <<<'
  ].join('\n');
  const r = UB.readUpdateCommandFromPatchText(content);
  assert.ok(r.found);
  assert.deepStrictEqual(r.command, {
    action: 'install',
    version: '2.5.72',
    ts: 1798030000,
    nonce: '1798030:abc123'
  });

  // 不带引号的 nonce（含冒号）与空值
  const content2 = [
    '      winetoken:',
    '        updateCommand:',
    '          action: install',
    '          version: 2.5.72',
    '          nonce: 1798030:xyz',
    '        models: []'
  ].join('\n');
  const r2 = UB.readUpdateCommandFromPatchText(content2);
  assert.strictEqual(r2.command.nonce, '1798030:xyz');
  assert.strictEqual(r2.command.version, '2.5.72');

  const contentNull = '      winetoken:\n        updateCommand: null\n        models: []';
  const r3 = UB.readUpdateCommandFromPatchText(contentNull);
  assert.ok(r3.found);
  assert.strictEqual(r3.command, null);
});

test('U17 client.js 升级弹窗不再直接解引用 updateStatus.*', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(!src.includes('updateStatus.latestVersion'), '禁止直接读取 updateStatus.latestVersion');
  assert.ok(!src.includes('updateStatus.currentVersion'), '禁止直接读取 updateStatus.currentVersion');
  assert.ok(!src.includes('updateStatus.releaseNotes'), '禁止直接读取 updateStatus.releaseNotes');
  assert.ok(src.includes('const modalVisible = showUpdateModal && (updateInFlight || updateDone || (updateAvailable && !!effectiveStatus))'));
});

test('U21 更新中禁点遮罩误关，完成后保留弹窗与胶囊重载徽标及 30 秒完成回执宽限', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(src.includes('const updateInFlight = !!(updateSubmitting || updateChannel);'));
  assert.ok(src.includes('const canDismissModal = !updateInFlight;'));
  assert.ok(src.includes('if (canDismissModal && e && e.target === e.currentTarget) setShowUpdateModal(false);'));
  assert.ok(src.includes("const updateBadgeText = updateInFlight ? '更' : (updateDone ? '重载' : '新');"));
  assert.ok(src.includes("updateDone ? '关闭' : '稍后'"));
  assert.ok(src.includes('const [updateTargetInfo, setUpdateTargetInfo] = React.useState(null);'));

  // 验证 checkAndUpdate 对刚完成（30 秒内）且版本已对齐的回执保留宽限，超过 30 秒则自然清理
  const U = require('../src/updater.js');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-recent-done-'));
  const tmpPlugin = path.join(tmpHome, 'plugin');
  const tmpStorage = path.join(tmpHome, '.dsh', 'storages');
  fs.mkdirSync(tmpPlugin, { recursive: true });
  fs.mkdirSync(tmpStorage, { recursive: true });
  fs.writeFileSync(path.join(tmpPlugin, 'package.json'), JSON.stringify({ name: 'demo', version: '2.5.72' }), 'utf8');
  const mockRelease = {
    tag_name: 'v2.5.72',
    body: 'ok',
    html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.72',
    draft: false,
    prerelease: false,
    assets: []
  };
  try {
    // 场景 1：刚完成 1 秒前
    fs.writeFileSync(path.join(tmpStorage, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: true,
      currentVersion: '2.5.72',
      latestVersion: '2.5.72',
      tagName: 'v2.5.72',
      installPhase: 'done',
      installProgress: 100,
      installResult: { ok: true, needReload: true, version: '2.5.72' },
      checkedAt: Date.now() - 1000
    }), 'utf8');
    const r1 = await U.checkAndUpdate({
      home: tmpHome,
      storageDir: tmpStorage,
      pluginRoot: tmpPlugin,
      quiet: true,
      fetchJSON: async () => mockRelease
    });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.hasUpdate, false);
    assert.strictEqual(r1.installPhase, 'done');
    assert.strictEqual(r1.installProgress, 100);
    assert.strictEqual(r1.installResult && r1.installResult.ok, true);

    // 场景 2：完成已超过 30 秒，应重置回 idle
    fs.writeFileSync(path.join(tmpStorage, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: false,
      currentVersion: '2.5.72',
      latestVersion: '2.5.72',
      tagName: 'v2.5.72',
      installPhase: 'done',
      installProgress: 100,
      installResult: { ok: true, needReload: true, version: '2.5.72' },
      checkedAt: Date.now() - 60000
    }), 'utf8');
    const r2 = await U.checkAndUpdate({
      home: tmpHome,
      storageDir: tmpStorage,
      pluginRoot: tmpPlugin,
      quiet: true,
      fetchJSON: async () => mockRelease
    });
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.installPhase, 'idle');
    assert.strictEqual(r2.installProgress, null);
    assert.strictEqual(r2.installResult, null);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('U18 client.js 正确 await requestUpdate 与 writeInstallCommand', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(src.includes('await bridge.requestUpdate(version, activeNonce)'));
  assert.ok(src.includes('const handleInstallClick = async () =>'));
  assert.ok(src.includes('const res = await writeInstallCommand(targetVer, nextNonce)'));
});

test('U19 client.js updatePrefs 具备 localStorage 持久化兜底', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(src.includes('__WINETOKEN_UPDATE_PREFS__'));
  assert.ok(src.includes('readLocalUpdatePrefs'));
  assert.ok(src.includes('writeLocalUpdatePrefs'));
});

test('U20 client.js 升级弹窗通过 createPortal 挂载至 document.body', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(src.includes("require('react-dom')"));
  assert.ok(src.includes('ReactDOM.createPortal(updateModalNode, document.body)'));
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
