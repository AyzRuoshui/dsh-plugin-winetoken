// -*- coding: utf-8 -*-
/**
 * v2.5.65 发版：打 shipping tarball（含顶层目录，对齐 ghproxy 归档布局）->
 * 算 SHA-256 -> 产 checksums.txt -> 创建 Release -> 上传两个 asset（供 L3 可信更新校验安装）。
 * 保留 GitHub / ghproxy 手动安装直链；不上传任何内部文档。
 *
 * v2.5.65 变更：未指定生图模型时不再误选付费模型——生图模型清单与站内价格内置工具提示词（禁止留空自动选用、选型前报备价格），默认选择器三处改认 badge 限免标记并显式优先限免模型，静态价格表对齐线上实时价（flare ¥0.05、sunburst ¥0.10），工具路径补传 quality 参数。
 * 保留项：muse-ember-1.1 已下架（v2.5.64），NB3 带参考图修复、DSH 0.3.0 放行与 v2.5.60 视频取片修复保留。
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

  const releaseTitle = `Release ${version} - 生图默认模型修复与价格对齐`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- **未指定生图模型不再误选付费模型（本版）**：此前用户未点名模型时可能留空走自动选用，因服务端清单无价格字段、限免判断恒失效而回退到清单首项付费模型并实际扣费；现生图模型清单与站内实时价格已内置 AI 工具提示词（必须显式传模型 ID、未指定时用唯一限免的 sensenova-u1.6-lite、选型前先告知模型与价格并获确认），工坊/画布/AI 工具三处默认选择器同步改认限免标记并显式优先限免模型，代码层双重兜底
- **静态价格表对齐线上实时价**：GPT-Image 2.6 Flare ¥0.10 更正为 ¥0.05/张、Sunburst ¥0.15 更正为 ¥0.10/张（含会员价同步）；服务端未下发价格时界面显示「价待确认」不再误显示免费；视频静态价已与线上核对一致未改。当前生图基准价：sensenova-u1.6-lite ¥0.00（限免）、nano-banana-2.1/3 各 ¥0.03、flare ¥0.05、sunburst ¥0.10、grok-imagine-image-2.0 ¥0.50
- **对话生图画质参数生效**：生图工具的 quality 参数现已真正透传请求，Nano Banana 的 2K/medium、4K/high 映射在对话路径生效
- **下架失效模型 muse-ember-1.1（沿用 v2.5.64）**：上游免费腿于 2026-12-16 15:59 截止，东京测活连续 502（渠道 #48 上游错误），服务端已删除 abilities/models 行并从 manifest 清单移除；插件离线基线三处（cordis.patch.yml / src/parser.js / src/patch-engine.js）同步移除，双树测试全绿，其他模型与路由顺序不变
- **NB3 带参考图生图修复（沿用 v2.5.62）**：上传参考照片用 \`nano-banana-3\` 生成时此前必失败（画布把 nano 模型走错上行协议，原生工坊/工具仅认 nano-banana-2.1）；现站内画布、原生工坊与大模型生图工具三端统一放开 NB3 并走 generations JSON + \`images:[{url}]\` 口径，画质映射（medium/high）与 2.1 一致，\`nano-banana-2.1\` 继续在售、存量会话不受影响
- **DSH 0.3.0 放行（沿用 v2.5.61，真机验收通过）**：engines.dsh 为 >=0.2.2-rc.2 <0.4.0-0，0.2.x 仍可安装；已在 DSH 0.3.0-rc.2 宿主验证插件装载与形态探测、6 大工具注入、对话模型在线同步、付费工具未确认硬拦截、Key 存读与钱包收敛、站内画布握手已连接且画布数据与网页版不互通、旧版工坊与历史回退可用
- **视频取片修复（沿用 v2.5.60）**：服务端已渲染完成的长视频（15 秒档约 5 分钟）不再因等待超时被误报失败——轮询窗口 900 秒（≥10 分钟）；窗口耗尽改返回带任务号的 pending 结果，模型可用只读工具 \`winetoken_get_video_task\` 按任务号续查取片（不扣费、不重发），成功直接展示成片
- **创作工坊历史可找回**：提交即记录任务号、超时保留现场不删记录、续查把成片链接回填同一条历史；本地与磁盘双源合并，已回填成片不再被旧「生成中」覆盖
- **响应形态识别补全**：SUCCESS/FAILURE 大写、嵌套 data、result_url/content.url 等形态统一归一，失败终态立即上报不再空转到窗口耗尽
- **openpangu-2.1-pro 输出 64K 保持**：v2.5.59 的 384K→64K 压缩阈值修复继续生效（阈值 458752），DeepSeek V4 Pro / V4.1 Flash 的 384K 基线不动
- 兼容性：engines.dsh 为 >=0.2.2-rc.2 <0.4.0-0，放行 DSH 0.3.x 系列（含 rc 与正式版）；宿主后续小版本如遇接口变化，请先更新插件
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
