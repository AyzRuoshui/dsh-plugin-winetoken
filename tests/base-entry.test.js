// -*- coding: utf-8 -*-
/**
 * 内置国内加速入口的离线单测（零网络、零真实请求）。
 * 覆盖：两个预设/默认主站、跨进程持久化、sync/补丁回写不被冲回 www、
 * 客户端钱包区切换后 baseURL 与清单 URL 都跟随所选入口。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

function runWithTempHome(script) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-entry-'));
  fs.mkdirSync(path.join(home, '.dsh'), { recursive: true });
  try {
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: ROOT,
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
      timeout: 15000,
    });
    return out.trim();
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// ============================================================================
// 1. 预设：仅两项、默认 www
// ============================================================================

test('服务器入口仅两个预设：默认主站 www + 大陆，无自动探活', () => {
  const creds = require('../src/credentials.js');
  assert.deepEqual(Object.keys(creds.BASE_ENTRY_PRESETS), ['www', 'cn']);
  assert.equal(creds.BASE_ENTRY_PRESETS.www.origin, 'https://www.winetoken.asia');
  assert.equal(creds.BASE_ENTRY_PRESETS.cn.origin, 'http://8.136.29.218');
  assert.equal(creds.DEFAULT_BASE_ENTRY, 'www');
  assert.equal(creds.BASE_URL_REF_KEY, 'WINETOKEN_BASE_URL');

  const out = runWithTempHome(`
    const c = require('./src/credentials.js');
    console.log([c.getBaseEntry(), c.getEntryOrigin(), c.getResolvedBaseUrl(), c.hasExplicitBaseEntry()].join('|'));
  `);
  assert.equal(out, 'www|https://www.winetoken.asia|https://www.winetoken.asia/v1|false');
});

// ============================================================================
// 2. 选定大陆：跨进程持久化 +  resolver 跟随
// ============================================================================

test('选定大陆后，跨进程解析 baseURL / origin 全部走大陆入口', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-entry-'));
  fs.mkdirSync(path.join(home, '.dsh'), { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  try {
    const first = execFileSync(process.execPath, ['-e', `
      const c = require('./src/credentials.js');
      c.saveBaseEntry('cn');
      console.log([c.getBaseEntry(), c.getEntryOrigin(), c.getResolvedBaseUrl()].join('|'));
    `], { cwd: ROOT, env, encoding: 'utf8' }).trim();
    assert.equal(first, 'cn|http://8.136.29.218|http://8.136.29.218/v1');

    // 第二个进程只读：验证落盘可读，不是仅内存态
    const second = execFileSync(process.execPath, ['-e', `
      const c = require('./src/credentials.js');
      console.log([c.getBaseEntry(), c.hasExplicitBaseEntry(), c.getResolvedBaseUrl()].join('|'));
    `], { cwd: ROOT, env, encoding: 'utf8' }).trim();
    assert.equal(second, 'cn|true|http://8.136.29.218/v1');

    // 非法值一律回退 www，不产生第三个入口
    const third = execFileSync(process.execPath, ['-e', `
      const c = require('./src/credentials.js');
      console.log(c.getBaseUrlForEntry('evil'), c.normalizeEntryValue('https://evil.example'));
    `], { cwd: ROOT, env, encoding: 'utf8' }).trim();
    assert.equal(third, 'https://www.winetoken.asia/v1');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. sync / 补丁回写以用户选定入口为准（不被冲回 www）
// ============================================================================

test('sync.loadConfig 与 provider 回写尊重大陆选择，不回写 www', () => {
  const out = runWithTempHome(`
    const c = require('./src/credentials.js');
    c.saveBaseEntry('cn');
    const s = require('./src/sync.js');
    const cfg = s.loadConfig();
    console.log(cfg.baseUrl);
  `);
  assert.equal(out, 'http://8.136.29.218/v1');

  // patch-engine 的序列化兜底也跟随选定入口
  const patched = runWithTempHome(`
    const c = require('./src/credentials.js');
    c.saveBaseEntry('cn');
    const p = require('./src/patch-engine.js');
    console.log(p.serializeProviderYaml({ id: 'winetoken' }));
  `);
  assert.match(patched, /baseURL: http:\/\/8\.136\.29\.218\/v1/);
  assert.doesNotMatch(patched, /baseURL: https:\/\/www\.winetoken\.asia\/v1/);
});

// ============================================================================
// 4. index.js 的清单 / v1/models 跟随所选入口（源码契约）
// ============================================================================

test('后台同步的 manifest 与 /v1/models URL 由所选入口生成', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src', 'index.js'), 'utf8');
  assert.match(source, /getEntryOrigin\(\)/);
  assert.match(source, /entryOrigin \+ '\/api\/subscription\/models\/manifest'/);
  assert.match(source, /entryOrigin \+ '\/v1\/models'/);
  assert.doesNotMatch(source, /const manifestUrl = 'https:\/\/www\.winetoken\.asia/);
  assert.doesNotMatch(source, /const gatewayUrl = 'https:\/\/www\.winetoken\.asia/);
});

// ============================================================================
// 5. 客户端（渲染进程）切换：默认 www，setBaseEntry 更新 baseURL 并持久化
// ============================================================================

test('客户端钱包区切换后 baseURL 与清单 URL 都走大陆入口', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-entry-'));
  fs.mkdirSync(path.join(home, '.dsh'), { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  try {
    const out = execFileSync(process.execPath, ['-e', `
      const store = {};
      global.localStorage = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; }
      };
      const c = require('./src/client.js');
      const before = c.getBaseEntry() + '|' + c.getBaseUrl();
      c.setBaseEntry('cn');
      const after = c.getBaseEntry() + '|' + c.getBaseUrl() + '|' + store.WINETOKEN_BASE_URL;
      console.log(before + ' || ' + after);
    `], { cwd: ROOT, env, encoding: 'utf8' }).trim();
    assert.equal(out,
      'www|https://www.winetoken.asia || cn|http://8.136.29.218|http://8.136.29.218');

    // 切换后 manifest 拉取地址 = 新 baseURL + 清单路径
    const manifest = execFileSync(process.execPath, ['-e', `
      const store = {};
      global.localStorage = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; }
      };
      const c = require('./src/client.js');
      c.setBaseEntry('cn');
      console.log(c.getBaseUrl() + '/api/subscription/models/manifest');
    `], { cwd: ROOT, env, encoding: 'utf8' }).trim();
    assert.equal(manifest, 'http://8.136.29.218/api/subscription/models/manifest');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. UI 落点：底部钱包区，只有两个选项，默认 www
// ============================================================================

test('入口开关落在底部钱包弹出层，仅两个选项且默认 www', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  const walletIdx = source.indexOf('钱包永久余额');
  const switchIdx = source.indexOf('服务器入口切换（底部钱包区');
  const apiKeyIdx = source.indexOf('// API 密钥管理卡片');
  assert.ok(walletIdx > 0 && switchIdx > 0 && apiKeyIdx > 0);
  assert.ok(switchIdx > walletIdx && switchIdx < apiKeyIdx,
    '入口开关必须位于钱包余额区之后、API 密钥卡片之前（底部钱包区，不在凭据设置页）');
  assert.match(source, /Object\.keys\(BASE_ENTRY_PRESETS\)\.map/);
  assert.match(source, /'主站 www'/);
  assert.match(source, /'大陆'/);
  assert.match(source, /不做自动探活\/自动切换/);
});
