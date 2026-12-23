// -*- coding: utf-8 -*-
/**
 * v2.5.72 发版：打 shipping tarball（含顶层目录，对齐 gh-proxy.com 归档布局）->
 * 算 SHA-256 -> 产 checksums.txt -> 创建 Release -> 上传两个 asset（供 L3 可信更新校验安装）。
 * 保留 GitHub / gh-proxy.com 手动安装直链；不上传任何内部文档或 src/config.json。
 *
 * v2.5.72 变更：修复 stale-command 静默无回执；更新进行中禁用遮罩误关；已更新待重载保留弹窗与胶囊「重载」徽标，checkAndUpdate 保留 30 秒完成回执宽限。
 * 保留项：v2.5.71 Gemini 4 Helium 切换与 0.3.x 升级弹窗/进度条修复、v2.5.67 创作工坊与画布下线、v2.5.66 内置一键更新修复。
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
// 顶层目录：与 GitHub archive / ghproxy 归档布局一致，pnpm 直装不再摊平 src、不再丢 dist。
const topDir = `${REPO_NAME}-${version}/`;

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
      else if (name.isFile()) entries.push({ name: topDir + path.join(relDir, name.name).replace(/\\/g, '/'), full });
    }
  };
  // v2.5.66：scripts/ 必须进发布包——updater 顶层 require ../scripts/tar-util.cjs，
  // 且 safe_install/release 等维护脚本随包分发；此前只收 src/dist/locale 导致
  // Release asset 安装的用户更新器加载即失败。
  ['src', 'dist', 'locale', 'scripts'].forEach(pushDir);
  ['cordis.patch.yml', 'icon.svg', 'README.md', 'package.json'].forEach((name) => {
    const full = path.join(rootDir, name);
    if (fs.existsSync(full)) entries.push({ name: topDir + name, full });
  });
  // 排除运行时状态/凭据类文件、src/config.json 及临时发版脚本；
  // src/config.json 不在 updater.js 代码白名单内，混入会导致整包拒绝 (unsafe-package)。
  const blacklist = /\.credentials|update_status\.json$|update_prefs\.json$|update_command\.json$|failstreak\.json$|\/src\/config\.json$|\.release-upload-tmp\.cjs$|\/gen-upload-tmp\.cjs$/i;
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

  const releaseTitle = `Release ${version} - 升级弹窗交互与回执体验修复`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- **修复升级弹窗误关与完成后提示一闪而没（本版）**：更新进行中禁用点击遮罩、关闭按钮与「稍后」防误触关掉进度条；安装完成后（\`updateDone\`）保持弹窗并显示绿色 \`100%\` 完成提示与「关闭」按钮，胶囊同步保留「重载」徽标便于随时点开查看
- **修复 \`stale-command\` 静默无回执与完成回执宽限（本版）**：Node 侧状态文件缺失时自动补跑 \`checkAndUpdate\` 并在 \`stale-command\` 分支回写 \`updateResult\`（渲染端补对应错误文案）；\`checkAndUpdate\` 对刚完成（\`ok: true\` 且版本已对齐）的回执保留 30 秒宽限窗口，防止前端未及轮询就清回 \`idle\`
- **模型阵容同步（保留 v2.5.71）**：下架 \`gemini-4-hydrogen\`，上架 \`gemini-4-helium\`（1M 上下文 / 65536 最大输出 / 原生图文 / low、medium、high 三档思考），离线基线三处（src/parser.js / src/patch-engine.js / cordis.patch.yml）已对齐
- **加速镜像**：国内加速下载地址使用 \`gh-proxy.com\`
- **保留全部对话模型同步、绘图/视频工具与账户能力**：保留 \`Kimi K3.2 Flash\`、\`openpangu-2.1-pro\` 等全量对话模型、\`winetoken_get_video_task\` 视频续查工具、底部双账轨胶囊、服务器主站/大陆入口切换与 API Key 凭据同步；创作工坊与画布已于 v2.5.67 下线（画布能力独立迁移至 BeefTV 插件方案）
- **DSH 0.2.x 与 0.3.x 双兼容**：engines.dsh 为 >=0.2.2-rc.2 <0.4.0-0
- 发布安全：Release 提供 tarball 与 checksums.txt 两个 asset，供更新器校验安装；不下载或执行远程 JS

SHA-256: ${artifacts.sha256}

---

### 安装与使用方法 (DSH 客户端直接操作 · 推荐)

1. 打开 **DeepSeek** 客户端，进入左侧 **「插件」** 页面；
2. 点击右上角 **「+ 添加插件」**，选择 **「安装第三方插件」**；
3. 粘贴安装地址：
   \`\`\`
   https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/${version}.tar.gz
   \`\`\`
   国内加速下载地址：
   \`\`\`
   https://gh-proxy.com/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/${version}.tar.gz
   \`\`\`
   也可下载本 Release 的校验包并用 checksums.txt 校验后再手动安装（本版 tarball 已含顶层目录，直装布局正确）。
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
