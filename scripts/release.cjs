// -*- coding: utf-8 -*-
/**
 * v2.5.74 发版：打 shipping tarball（含顶层目录，对齐 gh-proxy.com 归档布局）->
 * 算 SHA-256 -> 产 checksums.txt -> 创建 Release -> 上传两个 asset（供 L3 可信更新校验安装）。
 * 保留 GitHub / gh-proxy.com 手动安装直链；不上传任何内部文档或 src/config.json。
 *
 * v2.5.74 变更：DSH 0.3.0-rc.5 / 0.4.0-rc.1 适配（顶层 engines.dsh、SEED_WORDS 更新、动态 User-Agent、视频错误前缀修正），合并 v2.5.73 的 hy4.1-flash 离线基线。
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

  const releaseTitle = `Release ${version} - DSH 0.4.0-rc.1 适配与 hy4.1-flash 基线合并`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- **DSH 0.3.0-rc.5 / 0.4.0-rc.1 适配（本版）**：新增顶层 \`engines.dsh: ">=0.2.2-rc.2 <0.5.0-0"\`（同步镜像 \`dsh.engines.dsh\`），对齐宿主 \`plugin-compatibility.ts\` 校验路径；已在 DSH \`0.3.0-rc.5\` 与 \`0.4.0-rc.1\` 隔离环境完成安装、\`--dump-config\`、\`0.4.0-rc.1\` Host 启动（5 大工具与动态模型同步正常、stderr 为空）及 WineToken 网关 \`pi-ai 1.8+\` 请求体兼容性实测
- **合并 v2.5.73 模型基线**：离线基线三处（\`src/parser.js\` / \`src/patch-engine.js\` / \`cordis.patch.yml\`）保留 \`hy4.1-flash\`（960K / 64K / 图文 / 三档思考）并对齐 \`hy4\` \`maxTokens: 64000\`
- **清理与小修复（本版）**：\`scripts/build-client.cjs\` \`SEED_WORDS\` 更新为 \`@deepseek-ai/dsh-client-*\`；\`src/sync.js\` \`User-Agent\` 改为动态读取 \`package.json\` 版本；修正 \`winetoken_generate_video\` 兜底错误前缀为 \`AI 视频生成失败:\`
- **保留历史修复**：保留 \`v2.5.72\` 升级弹窗防误关 / 完成回执宽限、\`gemini-4-helium\`、\`Kimi K3.2 Flash\`、\`openpangu-2.1-pro\`、\`winetoken_get_video_task\` 续查工具与底部双账轨胶囊
- **加速镜像**：国内加速下载地址使用 \`gh-proxy.com\`
- **DSH 0.2.x / 0.3.x / 0.4.0-rc.1 兼容**：顶层 engines.dsh（及 dsh.engines.dsh）为 >=0.2.2-rc.2 <0.5.0-0（注：DSH \`>=0.2.3-alpha.1\` CLI/源码运行要求 Node.js \`>=24.22.3\`，桌面端自带运行时不受影响）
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
