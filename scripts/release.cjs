// -*- coding: utf-8 -*-
/**
 * v2.5.68 发版：打 shipping tarball（含顶层目录，对齐 ghproxy 归档布局）->
 * 算 SHA-256 -> 产 checksums.txt -> 创建 Release -> 上传两个 asset（供 L3 可信更新校验安装）。
 * 保留 GitHub / ghproxy 手动安装直链；不上传任何内部文档。
 *
 * v2.5.68 变更：宿主 0.3.0 沙箱适配——0.3.x 渲染进程 sandbox 禁 fs 导致旧文件桥失效，检测改双通道（文件桥优先 + 渲染端 GitHub fetch 兜底），更新命令改走 settings 通道（providers.winetoken.updateCommand，宿主 Node 侧消费后清理），版本号构建期注入 bundle；0.2.x 宿主行为完全不变。
 * 保留项：v2.5.67 创作工坊与画布下线、v2.5.66 内置一键更新修复、v2.5.65 生图默认模型与定价对齐。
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

  const releaseTitle = `Release ${version} - 宿主 0.3.0 沙箱适配（升级弹窗修复）`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- **修复 0.3.x 宿主上升级弹窗不出现（本版）**：DSH 0.3.0 渲染进程沙箱禁用 Node 文件访问，旧更新状态文件桥失效。现检测改双通道：文件桥优先（0.2.x 宿主不变），不可用时渲染端直接向 GitHub 查询最新版；「立即更新」命令改经宿主 settings 通道下发，由插件宿主侧校验消费后安装（校验/备份/回滚链路不变）
- **升级方法**：从本版起，已安装旧版的用户会在胶囊上看到「新」徽标并自动弹出升级窗，点击「立即更新」即可在线升级；若你在 DSH 0.3.x 上从未见过弹窗，请用下方地址手动重装一次本版，之后可恢复自动更新
- **保留全部对话模型同步、绘图/视频工具与账户能力**：底部双账轨胶囊、服务器主站/大陆入口切换、API Key 凭据同步完整保留；创作工坊与画布已于 v2.5.67 下线（画布能力独立迁移至 BeefTV 插件方案）
- **生图默认模型与实时定价对齐（沿用 v2.5.65）**：未指定生图模型时显式传唯一限免 \`sensenova-u1.6-lite\`，模型清单与实时价格内置工具提示词
- **DSH 0.2.x 与 0.3.x 双兼容**：engines.dsh 为 >=0.2.2-rc.2 <0.4.0-0
- 发布安全：Release 提供 tarball 与 checksums.txt 两个 asset，供更新器校验安装；不下载或执行远程 JS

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
