// -*- coding: utf-8 -*-
const fs = require('fs');
const path = require('path');
const https = require('https');

const REPO_OWNER = 'AyzRuoshui';
const REPO_NAME = 'dsh-plugin-winetoken';
const GITHUB_TOKEN = process.argv[2] || process.env.GITHUB_TOKEN || '';

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = `v${pkg.version}`;

console.log(`[Release] Preparing GitHub Release for ${version}...`);

if (!GITHUB_TOKEN) {
  console.error('[错误] 缺少 GITHUB_TOKEN');
  process.exit(1);
}

function requestGithub(endpoint, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    const postBody = data ? JSON.stringify(data) : null;
    const options = {
      hostname: 'api.github.com',
      path: endpoint,
      method: method,
      headers: {
        'Authorization': `Bearer ${GITHUB_TOKEN.trim()}`,
        'User-Agent': 'WineToken-DSH-Release-Agent',
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(postBody ? {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postBody)
        } : {})
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(body || '{}'));
          } catch (e) {
            resolve(body);
          }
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

async function createRelease() {
  const releaseTitle = `Release ${version} - 更正：MiniMax 直调端点为 /v1/videos`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- 更正 v2.5.26 的直调端点错误：v2.5.26 契约把 MiniMax 直调端点误写为 \`/v1/videos/generations\`（该端点只接 grok-imagine-video-1.5、omni-1.2-flash 等模型，不接 MiniMax），本版更正为 \`/v1/videos\`，并写明端点分工——MiniMax 系列走 \`POST /v1/videos\` + 老格式请求体 \`{model, prompt, duration, resolution, first_frame_image}\`（首帧图可选）、\`GET /v1/videos/{task_id}\` 轮询；grok/omni 直调才走 \`/v1/videos/generations\`（\`GET /v1/videos/generations/{task_id}\` 轮询）
- 误判纠正：在 \`/v1/videos/generations\` 上直调 MiniMax 会被回 \`is not served by this plugin\`，那是走错端点，不是站方没接视频通道，不得据此误判；systemPrompt 第 4 条同步补端点分工提醒
- 保留原有纪律：必须走工具、禁 content 数组格式（服务端 400 拒收）、参数边界（MiniMax-H3 仅 768P / 5、6、10、15 秒，2K 必选 MiniMax-H3-2K）、先授权/单轮仅 1 次/失败原样报告/不得换模型；仅改动模型可见提示文本，不含任何请求实现变更
- 测试：扩展契约断言用例（视频工具 description 含 MiniMax 走 \`/v1/videos\` 的指向），用例总数保持 230，全量测试 230/230 通过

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
   https://ghproxy.net/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/${version}.tar.gz
   \`\`\`
4. 提示安装成功后，在弹出的重载提示中点击 **「重载窗口」** 即可。

> 说明：模型调用会在中转站产生额度消耗，请按自身额度使用。
`;

  try {
    const data = await requestGithub(`/repos/${REPO_OWNER}/${REPO_NAME}/releases`, 'POST', {
      tag_name: version,
      target_commitish: 'main',
      name: releaseTitle,
      body: releaseBody,
      draft: false,
      prerelease: false
    });
    console.log(`[发布成功] Release: ${data.html_url}`);
  } catch (e) {
    console.error('[发布失败]', e.message);
  }
}

createRelease();
