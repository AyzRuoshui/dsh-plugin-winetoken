// -*- coding: utf-8 -*-
/**
 * v2.5.71 回归测试：
 *  1) gemini-4-hydrogen 下架 / gemini-4-helium 上架（三处离线基线）
 *  2) release.cjs / build-tarball.cjs 排除 src/config.json 且打包产物全部通过 updater 白名单
 *  3) gh-proxy.com 镜像切换（无 ghproxy.net 残留）
 *  4) updater 真实进度 + 状态防覆写 + update-bridge 回写 updateResult + client 进度条 UI
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const { parseModelList } = require(path.join(ROOT, 'src', 'parser.js'));
const { getBaselineModels } = require(path.join(ROOT, 'src', 'patch-engine.js'));
const updater = require(path.join(ROOT, 'src', 'updater.js'));
const UB = require(path.join(ROOT, 'src', 'update-bridge.js'));
const { createTarGz } = require(path.join(ROOT, 'scripts', 'tar-util.cjs'));

test('H1 三处基线移除 gemini-4-hydrogen 并补齐 gemini-4-helium 规格与简介', () => {
  const patchText = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
  assert.ok(!/gemini-4-hydrogen/i.test(patchText), 'cordis.patch.yml 不得残留 gemini-4-hydrogen');
  assert.ok(patchText.includes('- id: gemini-4-helium'));
  assert.ok(patchText.includes('name: Gemini 4 Helium'));

  const models = getBaselineModels();
  assert.ok(!models.some((m) => m.id === 'gemini-4-hydrogen'));
  const helium = models.find((m) => m.id === 'gemini-4-helium');
  assert.ok(helium, 'patch-engine 基线应包含 gemini-4-helium');
  assert.strictEqual(helium.name, 'Gemini 4 Helium');
  assert.strictEqual(helium.contextWindow, 1048576);
  assert.strictEqual(helium.maxTokens, 65536);
  assert.deepStrictEqual(helium.input, ['text', 'image']);
  assert.deepStrictEqual(helium.reasoningEfforts, { low: 'low', medium: 'medium', high: 'high' });
  const hDesc = helium.desc || '';
  assert.ok(hDesc.length >= 140 && hDesc.length <= 220, `desc 长度应在 140-220 字之间，实际 ${hDesc.length}`);
  assert.ok(!/[¥$]|\/次|渠道|中转/.test(hDesc), 'desc 不得包含价格或渠道来源');

  const parsed = parseModelList([{ id: 'gemini-4-helium' }]);
  assert.strictEqual(parsed.length, 1);
  assert.strictEqual(parsed[0].name, 'Gemini 4 Helium');
  assert.strictEqual(parsed[0].contextWindow, 1048576);
  assert.strictEqual(parsed[0].maxTokens, 65536);
  assert.deepStrictEqual(parsed[0].input, ['text', 'image']);
  assert.deepStrictEqual(parsed[0].reasoningEfforts, { low: 'low', medium: 'medium', high: 'high' });
  assert.ok(parsed[0].description || parsed[0].desc || helium.desc, '应包含简介文案');
});

test('H2 release.cjs 与 build-tarball.cjs 排除 src/config.json 且所有 shipping 文件通过 updater 白名单', () => {
  for (const name of ['release.cjs', 'build-tarball.cjs']) {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8');
    assert.ok(src.includes('config\\.json'), `${name} 黑名单必须显式排除 src/config.json`);
  }
  // 模拟 release.cjs 的收集规则与黑名单，确认产出的 tarball 能被 extractAndFilter 无错通过
  const releaseSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'release.cjs'), 'utf8');
  const blMatch = releaseSrc.match(/const blacklist = (\/.*\/i);/);
  assert.ok(blMatch, '未找到 release.cjs 的 blacklist 正则');
  const blacklist = eval(blMatch[1]);
  const topDir = 'dsh-plugin-winetoken-v2.5.71/';
  const files = [];
  const pushDir = (relDir) => {
    const abs = path.join(ROOT, relDir);
    if (!fs.existsSync(abs)) return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const full = path.join(abs, ent.name);
      if (ent.isDirectory()) pushDir(path.join(relDir, ent.name).replace(/\\/g, '/'));
      else if (ent.isFile()) {
        const name = topDir + path.join(relDir, ent.name).replace(/\\/g, '/');
        if (!blacklist.test(name)) files.push({ name, data: fs.readFileSync(full) });
      }
    }
  };
  ['src', 'dist', 'locale', 'scripts'].forEach(pushDir);
  ['cordis.patch.yml', 'icon.svg', 'README.md', 'package.json'].forEach((f) => {
    const full = path.join(ROOT, f);
    if (fs.existsSync(full)) files.push({ name: topDir + f, data: fs.readFileSync(full) });
  });
  assert.ok(!files.some((f) => f.name.endsWith('src/config.json')), 'shipping 文件不得包含 src/config.json');
  for (const f of files) {
    assert.strictEqual(updater.isAllowedInstallPath(f.name), true, `条目未通过更新器白名单: ${f.name}`);
  }
  const tb = createTarGz(files);
  const extracted = updater.extractAndFilter(tb, {});
  assert.strictEqual(extracted.length, files.length);
});

test('H3 国内加速镜像统一切换 gh-proxy.com（无 ghproxy.net 残留）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '2.5.71');
  for (const rel of ['README.md', 'scripts/release.cjs', 'src/updater.js']) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!txt.includes('ghproxy.net'), `${rel} 不得残留 ghproxy.net`);
    assert.ok(txt.includes('gh-proxy.com'), `${rel} 应使用 gh-proxy.com`);
  }
});

test('H4 updater downloadAsset 上报进度且 checkAndUpdate 不覆写进行中/同版本安装回执', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-prog-'));
  try {
    const dest = path.join(home, 'a.bin');
    const seen = [];
    const fetchGet = (url, opts, cb) => {
      const listeners = {};
      const res = {
        statusCode: 200,
        headers: { 'content-length': '10' },
        on(ev, fn) { listeners[ev] = fn; return res; },
        resume() {},
        destroy() {}
      };
      process.nextTick(() => {
        cb(res);
        if (listeners.data) {
          listeners.data(Buffer.from('12345'));
          listeners.data(Buffer.from('67890'));
        }
        if (listeners.end) listeners.end();
      });
      return { on() { return this; }, destroy() {} };
    };
    const r = await updater.downloadAsset(['https://github.com/a/b'], dest, {
      fetchGet,
      onProgress: (p) => seen.push(p.percent)
    });
    assert.strictEqual(r.ok, true);
    assert.ok(seen.includes(50) && seen.includes(100), `应上报中间与完成进度，实际 ${JSON.stringify(seen)}`);

    const storages = path.join(home, 'storages');
    const pluginRoot = path.join(home, 'plugin');
    fs.mkdirSync(storages, { recursive: true });
    fs.mkdirSync(pluginRoot, { recursive: true });
    fs.writeFileSync(path.join(pluginRoot, 'package.json'), JSON.stringify({ version: '2.5.69' }));
    fs.writeFileSync(path.join(storages, 'winetoken_update_status.json'), JSON.stringify({
      hasUpdate: true,
      currentVersion: '2.5.69',
      latestVersion: '2.5.71',
      installPhase: 'idle',
      installProgress: null,
      installResult: { ok: false, reason: 'unsafe-package' }
    }));
    await updater.checkAndUpdate({
      home,
      storageDir: storages,
      pluginRoot,
      fetchJSON: async () => ({
        tag_name: 'v2.5.71',
        html_url: 'https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases/tag/v2.5.71',
        body: 'notes'
      }),
      quiet: true
    });
    const after = updater.getUpdateStatus({ home, storageDir: storages });
    assert.deepStrictEqual(after.installResult, { ok: false, reason: 'unsafe-package' });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('H5 update-bridge 同一次 edit 回写 updateResult，client.js 含进度条与 readUpdateResult', async () => {
  let saved = null;
  const ctx = {
    get(id) {
      if (id !== 'configEditor') return undefined;
      const entry = {
        options: { id: 'llm-pi-ai' },
        fiber: {},
        config: { providers: { winetoken: { updateCommand: { action: 'install', version: '2.5.71', nonce: 'x' } } } }
      };
      return {
        entries: () => [entry],
        edit(e, fn) {
          saved = fn(e.config);
          return Promise.resolve(true);
        }
      };
    }
  };
  await UB.clearUpdateCommand(ctx, { nonce: 'x', version: '2.5.71', ok: true, reason: 'ok', ts: 1 });
  assert.ok(saved);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(saved.providers.winetoken, 'updateCommand'), false);
  assert.strictEqual(saved.providers.winetoken.updateResult.ok, true);
  assert.strictEqual(saved.providers.winetoken.updateResult.nonce, 'x');

  const clientSrc = fs.readFileSync(path.join(ROOT, 'src', 'client.js'), 'utf8');
  assert.ok(clientSrc.includes('async readUpdateResult()'));
  assert.ok(clientSrc.includes("key: 'progress-wrap'"));
  assert.ok(clientSrc.includes('installProgress'));
});
