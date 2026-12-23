// -*- coding: utf-8 -*-
// v2.5.54 L3 可信更新：检查 / 弹窗状态机 / 校验失败 / 回滚 / 忽略版本 / 防穿越。
// 全程本地 fixture，零网络、零真实生成、零凭据。
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const updater = require('../src/updater.js');
const ui = require('../src/update-client.js');
const { createTarGz } = require('../scripts/tar-util.cjs');

function tmpDir(tag) {
  const d = path.join(os.tmpdir(), 'wt-update-test-' + tag + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function ctxFor(root) {
  return { home: path.join(root, '.dsh'), pluginRoot: path.join(root, 'plugin'), requireNonce: false };
}
function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function checksumsFor(name, buf) { return sha(buf) + '  ' + name + '\n'; }

// 把合法 tarball 的第一个文件名改成 ../evil.js 并重算 tar 头校验和（模拟恶意包）
function craftTraversalTar(validTar) {
  const b = Buffer.from(validTar);
  const nameField = b.slice(0, 100);
  nameField.fill(0);
  Buffer.from('../evil.js', 'utf8').copy(nameField, 0);
  nameField.copy(b, 0);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? 0x20 : b[i];
  const chk = Buffer.alloc(8, 0x20);
  Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(chk, 0);
  chk.copy(b, 148);
  return b;
}

test('检查：compareSemver / validateRelease / releaseNotes 纯文本摘要', () => {
  assert.equal(updater.compareSemver('2.5.54', '2.5.53'), 1);
  assert.equal(updater.compareSemver('2.5.53', '2.5.53'), 0);
  assert.equal(updater.compareSemver('2.5.52', '2.5.53'), -1);
  const good = updater.validateRelease({
    tag_name: 'v2.5.55',
    html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.55',
    body: '## 更新\n- **VIP 95折** <b>纯文本</b> 说明'
  });
  assert.equal(good.ok, true);
  assert.equal(good.version, '2.5.55');
  assert.equal(good.releaseNotes.includes('<'), false);
  assert.equal(good.releaseNotes.includes('VIP 95折'), true);
  assert.equal(updater.validateRelease({ tag_name: 'latest', html_url: good.releaseUrl }).reason, 'invalid-tag');
  assert.equal(updater.validateRelease({ tag_name: 'v2.5.55', html_url: 'https://evil.example/x' }).reason, 'invalid-url');
});

test('弹窗状态机：无更新 / 有更新 / 稍后 / 忽略本版本 / 更高版本仍弹', () => {
  const now = Date.now();
  const status = { hasUpdate: true, latestVersion: '2.5.56', currentVersion: '2.5.54' };
  assert.equal(ui.shouldPrompt({ hasUpdate: false, latestVersion: '2.5.56' }, {}, now), false);
  assert.equal(ui.shouldPrompt(status, {}, now), true);
  assert.equal(ui.shouldPrompt(status, { snoozedUntil: now + 3600000 }, now), false);
  assert.equal(ui.shouldPrompt(status, { ignoredVersion: '2.5.56' }, now), false);
  assert.equal(ui.shouldPrompt(status, { ignoredVersion: '2.5.55' }, now), true);
  assert.match(ui.phaseLabel('downloading', '2.5.56'), /下载中/);
  assert.match(ui.phaseLabel('done', '2.5.56'), /重载/);
  assert.match(ui.failureLabel('checksum-mismatch'), /校验失败/);
});

test('忽略版本：prefs 读写持久化，跨“会话”仍生效', () => {
  const root = tmpDir('prefs');
  const opts = ctxFor(root);
  updater.writePrefs({ ignoredVersion: '2.5.56', snoozedUntil: 0 }, opts);
  const reloaded = updater.readPrefs(opts);
  assert.equal(reloaded.ignoredVersion, '2.5.56');
  assert.equal(ui.shouldPrompt({ hasUpdate: true, latestVersion: '2.5.56' }, reloaded), false);
  assert.equal(ui.shouldPrompt({ hasUpdate: true, latestVersion: '2.5.57' }, reloaded), true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('校验失败：哈希不符 / checksums 缺失 / 格式非法 -> 拒绝安装且原文件零改动', async () => {
  const root = tmpDir('checksum');
  const opts = ctxFor(root);
  const plugin = opts.pluginRoot;
  fs.mkdirSync(path.join(plugin, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'README.md'), 'ORIGINAL');
  const before = fs.statSync(path.join(plugin, 'README.md')).mtimeMs;
  const tarball = createTarGz([{ name: 'README.md', data: Buffer.from('EVIL') }]);
  const { tarballName } = updater.buildDownloadUrls('2.5.55');

  const bad = await updater.installUpdate(Object.assign({}, opts, {
    version: '2.5.55',
    artifacts: { tarball, checksums: '0'.repeat(64) + '  ' + tarballName + '\n' }
  }));
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'checksum-mismatch');
  assert.equal(fs.readFileSync(path.join(plugin, 'README.md'), 'utf8'), 'ORIGINAL');
  assert.equal(fs.statSync(path.join(plugin, 'README.md')).mtimeMs, before);

  const missing = await updater.installUpdate(Object.assign({}, opts, {
    version: '2.5.55', artifacts: { tarball, checksums: 'GARBAGE\n' }
  }));
  assert.equal(missing.reason, 'checksum-missing');
  const noCs = await updater.installUpdate(Object.assign({}, opts, {
    version: '2.5.55', artifacts: { tarball, checksums: '' }
  }));
  assert.equal(noCs.reason, 'checksum-missing');
  assert.equal(fs.readFileSync(path.join(plugin, 'README.md'), 'utf8'), 'ORIGINAL');
  fs.rmSync(root, { recursive: true, force: true });
});

test('安装集成：校验通过后只覆写代码白名单，用户配置零改动，needReload', async () => {
  const root = tmpDir('install');
  const opts = ctxFor(root);
  const plugin = opts.pluginRoot;
  fs.mkdirSync(path.join(plugin, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(plugin, 'src'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'README.md'), 'OLD README');
  fs.writeFileSync(path.join(plugin, 'dist', 'client.js'), 'OLD CLIENT');
  fs.writeFileSync(path.join(plugin, 'src', 'config.json'), '{"apiKey":"USER-SECRET"}');
  const userCfgBefore = fs.readFileSync(path.join(plugin, 'src', 'config.json'), 'utf8');

  const tarball = createTarGz([
    { name: 'README.md', data: Buffer.from('NEW README') },
    { name: 'dist/client.js', data: Buffer.from('NEW CLIENT') },
    { name: 'src/index.js', data: Buffer.from('// new index') }
  ]);
  const { tarballName } = updater.buildDownloadUrls('2.5.55');
  const result = await updater.installUpdate(Object.assign({}, opts, {
    version: '2.5.55',
    artifacts: { tarball, checksums: checksumsFor(tarballName, tarball) }
  }));
  assert.equal(result.ok, true);
  assert.equal(result.needReload, true);
  assert.equal(fs.readFileSync(path.join(plugin, 'README.md'), 'utf8'), 'NEW README');
  assert.equal(fs.readFileSync(path.join(plugin, 'dist', 'client.js'), 'utf8'), 'NEW CLIENT');
  assert.equal(fs.readFileSync(path.join(plugin, 'src', 'index.js'), 'utf8'), '// new index');
  assert.equal(fs.readFileSync(path.join(plugin, 'src', 'config.json'), 'utf8'), userCfgBefore);
  const status = JSON.parse(fs.readFileSync(updater.statusPath(opts), 'utf8'));
  assert.equal(status.installResult.ok, true);
  assert.equal(status.installResult.needReload, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('回滚：写到第 N 个文件失败时逆序恢复备份，用户配置零改动', async () => {
  const root = tmpDir('rollback');
  const opts = ctxFor(root);
  const plugin = opts.pluginRoot;
  fs.mkdirSync(path.join(plugin, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(plugin, 'src'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'README.md'), 'ORIGINAL README');
  fs.writeFileSync(path.join(plugin, 'dist', 'client.js'), 'ORIGINAL CLIENT');
  fs.writeFileSync(path.join(plugin, 'src', 'user.json'), 'USER DATA');

  const tarball = createTarGz([
    { name: 'README.md', data: Buffer.from('CHANGED') },
    { name: 'dist/client.js', data: Buffer.from('SHOULD NOT LAND') }
  ]);
  const { tarballName } = updater.buildDownloadUrls('2.5.55');
  const originalRename = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (String(to).endsWith(path.join('dist', 'client.js'))) throw new Error('simulated write failure');
    return originalRename.call(fs, from, to);
  };
  let result;
  try {
    result = await updater.installUpdate(Object.assign({}, opts, {
      version: '2.5.55', artifacts: { tarball, checksums: checksumsFor(tarballName, tarball) }
    }));
  } finally {
    fs.renameSync = originalRename;
  }
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'write-failed');
  assert.equal(fs.readFileSync(path.join(plugin, 'README.md'), 'utf8'), 'ORIGINAL README');
  assert.equal(fs.readFileSync(path.join(plugin, 'dist', 'client.js'), 'utf8'), 'ORIGINAL CLIENT');
  assert.equal(fs.readFileSync(path.join(plugin, 'src', 'user.json'), 'utf8'), 'USER DATA');
  fs.rmSync(root, { recursive: true, force: true });
});

test('防穿越：tarball 含 ../evil.js -> 整包拒绝，零文件落地', async () => {
  const root = tmpDir('traversal');
  const opts = ctxFor(root);
  const plugin = opts.pluginRoot;
  fs.mkdirSync(plugin, { recursive: true });
  const valid = createTarGz([{ name: 'README.md', data: Buffer.from('x') }]);
  const evil = craftTraversalTar(valid);
  const { tarballName } = updater.buildDownloadUrls('2.5.55');
  const result = await updater.installUpdate(Object.assign({}, opts, {
    version: '2.5.55', artifacts: { tarball: evil, checksums: checksumsFor(tarballName, evil) }
  }));
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsafe-package');
  assert.equal(fs.existsSync(path.join(root, 'evil.js')), false);
  assert.equal(fs.existsSync(path.join(plugin, 'README.md')), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('下载源白名单：非法版本号被拒绝，合法版本号只产两条固定 URL', () => {
  assert.throws(() => updater.buildDownloadUrls('../../evil'), /非法版本号/);
  const urls = updater.buildDownloadUrls('2.5.55');
  assert.equal(urls.tarballUrls.length, 2);
  // v2.5.66：tarball 必须与 checksums 同源——Release asset，禁止再指 GitHub 自动源码归档
  assert.equal(urls.tarballUrls[0], 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/download/v2.5.55/dsh-plugin-winetoken-v2.5.55.tar.gz');
  assert.equal(urls.tarballUrls[1].startsWith('https://gh-proxy.com/https://github.com/'), true);
  assert.equal(updater.checkIntervalMs() >= 4 * 60 * 60 * 1000, true);
});

// v2.5.66 真实下载路径：用注入的假 https.get 覆盖 302 白名单跟随 / 恶意跳转拒绝 / 多 URL 回退，零真实网络。
function fakeRes(statusCode, headers, chunks) {
  const handlers = {};
  const res = {
    statusCode,
    headers: headers || {},
    resume() {},
    destroy() {},
    on(ev, fn) { handlers[ev] = fn; return res; },
    emitBody() {
      (chunks || []).forEach(c => handlers.data && handlers.data(Buffer.from(c)));
      handlers.end && handlers.end();
    }
  };
  return res;
}
function fakeReq() {
  const req = { on() { return req; }, destroy() {} };
  return req;
}

test('真实下载：302 到 GitHub CDN 白名单域自动跟随并落盘', async () => {
  const root = tmpDir('dlredir');
  const dest = path.join(root, 'pkg.tar.gz');
  const seen = [];
  const fetchGet = (url, opts, cb) => {
    seen.push(String(url));
    if (seen.length === 1) {
      const r = fakeRes(302, { location: 'https://release-assets.githubusercontent.com/x/pkg.tar.gz' });
      process.nextTick(() => cb(r));
    } else {
      const r = fakeRes(200, {}, ['PAYLOAD']);
      process.nextTick(() => { cb(r); r.emitBody(); });
    }
    return fakeReq();
  };
  const res = await updater.downloadAsset(['https://github.com/x/y/releases/download/v1/pkg.tar.gz'], dest, { fetchGet });
  assert.equal(res.ok, true);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].startsWith('https://release-assets.githubusercontent.com/'), true);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'PAYLOAD');
  fs.rmSync(root, { recursive: true, force: true });
});

test('真实下载：302 到恶意域拒绝跟随，改试下一条 URL', async () => {
  const root = tmpDir('dlevil');
  const dest = path.join(root, 'pkg.tar.gz');
  const good = 'https://gh-proxy.com/https://github.com/x/y/releases/download/v1/pkg.tar.gz';
  const seen = [];
  const fetchGet = (url, opts, cb) => {
    seen.push(String(url));
    if (url.startsWith('https://evil')) throw new Error('不应访问恶意域: ' + url);
    if (seen.length === 1) {
      const r = fakeRes(302, { location: 'https://evil.example/payload' });
      process.nextTick(() => cb(r));
    } else {
      const r = fakeRes(200, {}, ['OK2']);
      process.nextTick(() => { cb(r); r.emitBody(); });
    }
    return fakeReq();
  };
  const res = await updater.downloadAsset(['https://github.com/x/y/releases/download/v1/pkg.tar.gz', good], dest, { fetchGet });
  assert.equal(res.ok, true);
  assert.equal(seen.includes(good), true);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'OK2');
  fs.rmSync(root, { recursive: true, force: true });
});

test('真实下载：全部 URL 失败返回 download-failed（不写文件）', async () => {
  const root = tmpDir('dlfail');
  const dest = path.join(root, 'pkg.tar.gz');
  const fetchGet = (url, opts, cb) => {
    const r = fakeRes(302, { location: 'https://evil.example/x' });
    process.nextTick(() => cb(r));
    return fakeReq();
  };
  const res = await updater.downloadAsset(['https://github.com/a', 'https://github.com/b'], dest, { fetchGet });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'download-failed');
  assert.equal(fs.existsSync(dest), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('版本检测回退：跳转解析 tag 构造合法 release 对象', async () => {
  const rel = await updater.fetchReleaseViaRedirect(async (u) => {
    assert.equal(u, 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/latest');
    return '/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.66';
  });
  assert.equal(rel.tag_name, 'v2.5.66');
  assert.equal(rel.html_url, 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.66');
  const v = updater.validateRelease(rel);
  assert.equal(v.ok, true);
  assert.equal(v.version, '2.5.66');
  const none = await updater.fetchReleaseViaRedirect(async () => 'no tag here');
  assert.equal(none, null);
});

test('安装白名单：scripts/*.cjs 放行（updater 依赖 tar-util 随包更新），越界路径仍拒', () => {
  assert.equal(updater.isAllowedInstallPath('scripts/tar-util.cjs'), true);
  assert.equal(updater.isAllowedInstallPath('dsh-plugin-winetoken-v2.5.66/scripts/release.cjs'), true);
  assert.equal(updater.isAllowedInstallPath('scripts/evil.sh'), false);
  assert.equal(updater.isAllowedInstallPath('src/config.json'), false);
  assert.equal(updater.isAllowedInstallPath('../evil.js'), false);
});
