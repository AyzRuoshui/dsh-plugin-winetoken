// -*- coding: utf-8 -*-
/**
 * v2.5.58 发版：打 shipping tarball（含顶层目录，对齐 ghproxy 归档布局）->
 * 算 SHA-256 -> 产 checksums.txt -> 创建 Release -> 上传两个 asset（供 L3 可信更新校验安装）。
 * 保留 GitHub / ghproxy 手动安装直链；不上传任何内部文档。
 *
 * v2.5.58 变更：画布计价引擎随旧工坊一并下线——
 * 删除画布计价引擎 canvas-pricing（双树），移除 cost/vipCost 族字段读取与旧工坊计价相关死代码，
 * 服务端 Manifest 同步移除生图/生视频 cost 族价格字段；旧版工坊回退开关保留。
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
  ['src', 'dist', 'locale'].forEach(pushDir);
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

  const releaseTitle = `Release ${version} - 画布计价引擎下线：canvas-pricing 删除 + cost 族字段清理`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- **画布计价引擎下线（随旧工坊一并删除）**：创作工坊已由站内无限画布替换，旧画布计价引擎 canvas-pricing.js 计价无用，双树（基线/公开）整体删除该模块，并同步移除其全部消费点（画布价格徽章计算与渲染、sibling 注册表/打包表条目、manifest 归一化的 cost/vipCost 族字段读取）
- **旧工坊计价相关死代码清理**：旧版画布（LegacyCanvasWorkspace）与创作工坊主工作台（StudioPage）内的价格徽标、模型下拉价格标签与预估消耗展示全部下线；旧版工坊回退开关本身保留，切回旧版工坊仍可正常生图/生视频，仅不再展示价格
- **服务端 Manifest 价格字段清理**：生图模型 cost/vipCost、生视频模型 costPerSec/vipCostPerSec/costPerSecByResolution/vipCostPerSecByResolution 及自动生图默认价字段随计价引擎一并移除，实际扣费以服务端计费为准
- **价格链路保留**：余额预检（BILLING-03）与钱包/套餐账务展示不受影响；模型选择仍按 Manifest 动态矩阵
- **模型基线覆盖**：openpangu-2.1-pro 等在架对话推理模型规格与介绍随基线同步，服务端 Manifest 热更新为准
- **视频生成历史可找回**：提交即记录任务号、超时保留现场、续查回填结果，轮询上限 900s 防卡死
- 兼容性止血：engines.dsh 维持 >=0.2.2-rc.2 <0.3.0-0，阻止宿主 0.3.0 系列自动安装；0.3.0 全量适配中，暂勿升级宿主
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
