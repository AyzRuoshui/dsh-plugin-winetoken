// -*- coding: utf-8 -*-
/**
 * v2.5.54 发版：打 shipping tarball -> 算 SHA-256 -> 产 checksums.txt ->
 * 创建 Release -> 上传两个 asset（供 L3 可信更新校验安装）。
 * 保留 GitHub / ghproxy 手动安装直链；不上传任何内部文档。
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { createTarGz } = require('./tar-util.cjs');

const REPO_OWNER = 'AyzRuoshui';
const REPO_NAME = 'dsh-plugin-winetoken';
const GITHUB_TOKEN = process.argv[2] || process.env.GITHUB_TOKEN || '';

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = `v${pkg.version}`;
const tarballName = `dsh-plugin-winetoken-${version}.tar.gz`;

console.log(`[Release] Preparing GitHub Release for ${version}...`);

if (!GITHUB_TOKEN) {
  console.error('[错误] 缺少 GITHUB_TOKEN');
  process.exit(1);
}

function requestGithub(endpoint, method = 'GET', data = null, host = 'api.github.com', contentType = '') {
  return new Promise((resolve, reject) => {
    const postBody = data ? (Buffer.isBuffer(data) ? data : JSON.stringify(data)) : null;
    const headers = {
      'Authorization': `Bearer ${GITHUB_TOKEN.trim()}`,
      'User-Agent': 'WineToken-DSH-Release-Agent',
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(postBody && !Buffer.isBuffer(postBody) ? {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postBody)
      } : {})
    };
    if (Buffer.isBuffer(postBody)) {
      headers['Content-Type'] = contentType || 'application/octet-stream';
      headers['Content-Length'] = postBody.length;
    }
    const options = { hostname: host, path: endpoint, method, headers };
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(body || '{}')); } catch (e) { resolve(body); }
        } else {
          reject(new Error(`GitHub API [${method} ${endpoint}] 返回 HTTP ${res.statusCode}: ${body}`));
        }
      });
    });
    req.on('error', reject);
    if (postBody) req.write(postBody);
    req.end();
  });
}

function collectShippingFiles() {
  const entries = [];
  const pushDir = (relDir) => {
    const abs = path.join(rootDir, relDir);
    if (!fs.existsSync(abs)) return;
    for (const name of fs.readdirSync(abs, { withFileTypes: true })) {
      const full = path.join(abs, name.name);
      if (name.isDirectory()) pushDir(path.join(relDir, name.name).replace(/\\/g, '/'));
      else if (name.isFile()) entries.push({ name: path.join(relDir, name.name).replace(/\\/g, '/'), full });
    }
  };
  ['src', 'dist', 'locale'].forEach(pushDir);
  ['cordis.patch.yml', 'icon.svg', 'README.md', 'package.json'].forEach((name) => {
    const full = path.join(rootDir, name);
    if (fs.existsSync(full)) entries.push({ name, full });
  });
  // 仅排除运行时状态/凭据类文件；内部文档不在 shipping 收集范围内，无需在此出现其字面量。
  const blacklist = /\.credentials|update_status\.json$|update_prefs\.json$|update_command\.json$|failstreak\.json$/i;
  return entries.filter(e => !blacklist.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
}

function buildArtifacts() {
  const files = collectShippingFiles().map(e => ({ name: e.name, data: fs.readFileSync(e.full) }));
  const tarball = createTarGz(files);
  const sha256 = crypto.createHash('sha256').update(tarball).digest('hex');
  const checksums = `${sha256}  ${tarballName}\n`;
  return { tarball, checksums, sha256, fileCount: files.length };
}

async function uploadAsset(releaseId, name, buffer, contentType) {
  const endpoint = `/repos/${REPO_OWNER}/${REPO_NAME}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
  return requestGithub(endpoint, 'POST', buffer, 'uploads.github.com', contentType);
}

async function createRelease() {
  const artifacts = buildArtifacts();
  console.log(`[Release] Tarball ${tarballName}: ${artifacts.fileCount} files, SHA-256 ${artifacts.sha256}`);

  const releaseTitle = `Release ${version} - 分组折扣同步（VIP 95折 / SVIP+Super 9折）+ DSH 0.3.0 止血 + 可信一键更新 + 音频模型下架`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- 分组折扣同步：VIP 95 折、SVIP / Super 9 折；生图 / 视频价格显示与离线兜底价全部按新折扣刷新，实际扣费以服务端为准
- 兼容性止血：engines.dsh 收紧为 >=0.2.2-rc.2 <0.3.0-0，阻止宿主 0.3.0 系列（含 rc.1）自动安装；0.3.0 适配中，暂勿升级宿主
- 可信一键更新：开机 + 每 4 小时只读检查新版本，胶囊出现「新」徽标与居中弹窗（版本号 / 更新摘要 / [立即更新][稍后][忽略本版本]）。仅用户点击后下载 Release 包与 checksums.txt，SHA-256 校验通过且逐文件备份后才增量安装，失败自动回滚；完成后请重载窗口生效。v2.5.54 本身仍需手动安装一次，弹窗从下一版起生效
- openpangu-2.1-pro（华为 openPangu）离线基线维持 512K 上下文 / 384K 输出，本单不动模型阵容
- 音频模型不再在插件内展示（生图 / 生视频 / 对话照常；API 调用不受影响）
- 视频生成历史可找回：提交成功即落一条「生成中 + 任务号」记录，轮询超时不删记录，创作工坊历史自动续查服务端并回填成片链接；超时后仍可按任务号找回，请勿重复提交
- 发布安全：新增 tarball 与 checksums.txt 两个 Release asset，供更新器校验安装；不下载或执行远程 JS

SHA-256: ${artifacts.sha256}

---

### 安装与使用方法 (DSH 客户端直接操作 · 推荐)

1. 打开 **DeepSeek** 客户端，进入左侧 **「插件」** 页面；
2. 点击右上角 **「+ 添加插件」**，选择 **「安装第三方插件」**；
3. 粘贴安装地址：
   \`\`\`
   https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/tags/${version}.tar.gz
   \`\`\`
   国内加速下载地址：
   \`\`\`
   https://ghproxy.net/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/${version}.tar.gz
   \`\`\`
   也可下载本 Release 的校验包并用 checksums.txt 校验后再手动安装。
4. 提示安装成功后，在弹出的重载提示中点击 **「重载窗口」** 即可。

> 说明：模型调用会在中转站产生额度消耗，请按自身额度使用。
`;

  const release = await requestGithub(`/repos/${REPO_OWNER}/${REPO_NAME}/releases`, 'POST', {
    tag_name: version,
    target_commitish: 'main',
    name: releaseTitle,
    body: releaseBody,
    draft: false,
    prerelease: false
  });
  console.log(`[发布成功] Release: ${release.html_url}`);

  if (release.id) {
    await uploadAsset(release.id, tarballName, artifacts.tarball, 'application/gzip');
    await uploadAsset(release.id, 'checksums.txt', Buffer.from(artifacts.checksums, 'utf8'), 'application/octet-stream');
    console.log('[资产上传成功] tarball + checksums.txt');
  }
}

createRelease().catch(err => {
  console.error('[发布失败]', err.message);
  process.exit(1);
});
