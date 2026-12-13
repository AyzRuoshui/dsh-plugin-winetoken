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
  const releaseTitle = `Release ${version} - 视频轮询上限 900s + 历史可找回（提交即记录/超时保留/续查回填）；音频官方价 + 大陆加速与 writer lock 修复`;
  const releaseBody = `## DeepSeek WineToken 插件 ${version}

- 视频轮询上限 300s → 900s（3 秒 × 300 次）：H3 实测 296 秒才 SUCCESS，不再被误判超时；轮询期间状态文案逐次刷新，UI 不假死
- 任务历史可找回：提交成功即落一条「生成中 + 任务号」记录；轮询超时不删记录；打开创作工坊历史自动续查服务端并回填成片链接，超时后仍可按任务号找回，勿重复提交
- 超时文案带任务号 + 历史核对/续查入口，并说明服务端判失败才原路退款

- 官方定价落地：MiniMax-Speech ¥3.5/万字符、MiniMax-Transcribe ¥2.5/小时（VIP 8 折沿用现有口径），manifest / 价目 / 插件基线三处一致
- 修复配置加载层把 provider=minimax 降级为 bailian 导致 /v1/audio/speech 误发百炼端点 404 的问题

- 大陆加速真实生效：入口切换同步把宿主 settings 的 providers.winetoken.baseURL 写为所选地址，模型列表与对话请求统一走新入口，不再只改 UI
- 解除手动编辑锁死：读取不再用 mutate([]) 抢占整份 package.json writer lock；插件写入单飞串行且严格限定在 providers.winetoken 子路径，其他供应商与手动编辑不再被连带锁死
- lock 超时可恢复：writer lock 超时按可恢复错误处理，等待在途写入落地后有限重试，失败释放队列槽，不遗留占锁状态
- openpangu-2.1-pro（华为 openPangu）离线基线维持 512K 上下文 / 384K 输出，本单不动模型阵容
- 测试：双树隔离 HOME npm test 全绿；构建产物 0 裸/相对 require，双树 dist SHA 一致；全程未调用任何模型、未改生产配置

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
