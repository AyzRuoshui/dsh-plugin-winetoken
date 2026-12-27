# DeepSeek Harness (DSH) - WineToken 原生聚合插件

[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.2~0.4.0--rc.1-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![Version](https://img.shields.io/badge/version-2.5.74-green.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![GitHub Release](https://img.shields.io/github/v/release/AyzRuoshui/dsh-plugin-winetoken)](https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases)

专为 **DeepSeek Harness (dsh) 桌面客户端** 打造的原生官方规范增强插件。仅需配置 WineToken API Key，即可一键将全平台真实上架的精选推理模型（王者荣耀灵宝、GLM-5、Kimi、MiniMax、SenseNova、DeepSeek-V4 等）无缝导入 Harness，在对话内直接调用原生生图、视频生成、任务续查与本地文件只读读取工具，并在对话界面底部状态栏原生呈现双账轨（钱包永久余额与周期套餐配额）高精度进度监控。

---

## 核心特性

- **官方标准插件 Bundle 规范**：
  - 严格遵循 Harness 官方 Bundle 规范（`dsh.bundle.patch` 与 `dsh.client`）；
  - 配备完整的国际化元数据（`locale/zh.json`、`locale/en.json`）与纯矢量 SVG 图标；
  - **原生陈列于左侧边栏「插件」中心**，支持在界面中查看详情、启用与管理。
- **原生大模型工具调用 (Tool Calling)**：
  - **生图与视频工具**：对话中直接调用 `winetoken_generate_image`、`winetoken_generate_video`、`winetoken_get_video_task`，支持会话级滑动窗口熔断保护、900 秒长轮询与超时任务号续查；未指定生图模型时默认选用唯一限免 `sensenova-u1.6-lite`；
  - **本地只读文件工具**：注入 `winetoken_list_dir` 与 `winetoken_read_file`，支持白名单目录（`~/.dsh/storages` 与当前工作目录）内只读浏览与读取文本、`.docx` 正文及图片垫图复用。
- **对话底部状态栏原生资产展示 (双账轨引擎)**：
  - 无缝接入状态栏（`conversation.composer.dock`），样式与官方风格深度契合；
  - 严格隔离“套餐限时配额”与“钱包永久资产”，支持主站 `www` 与大陆入口一键切换、API Key 宿主设置直写同步与可信一键更新（L3）；
  - 界面遵循零 Emoji 纯矢量极简工业设计，黑白双主题原生自适应。
- **开机模型动态同步与全模态规格推断**：
  - 启动时自动与 WineToken 官方 Manifest 中枢拉齐，映射真实上下文、输出上限与视觉/推理能力；
  - 彻底消除 TDZ 暂存死区风险，移除任意进程误杀逻辑，运行环境平稳可靠。

---

## 安装与使用

### 方式一：客户端界面原生安装 (推荐)
1. 打开 **DeepSeek Harness** 客户端；
2. 点击左侧边栏的 **「插件」** 图标；
3. 点击右上角的 **「+ 添加插件」**，在下拉菜单中选择 **「安装第三方插件」**；
4. 粘贴安装地址：
   - **国内免魔法高速镜像**：
     ```text
     https://gh-proxy.com/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/v2.5.74.tar.gz
     ```
   - **GitHub 官方直链**：
     ```text
     https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/v2.5.74.tar.gz
     ```
5. 点击确认完成安全增量安装；首次在底部点击状态胶囊配置 API Key 即可！

### 方式二：本地安全增量安装脚本 (离线或本地源码开发)
在工程根目录下运行安装脚本：
```bash
node scripts/safe_install.cjs
```

---

## 项目结构

```text
dsh-plugin-winetoken/
├── locale/
│   ├── zh.json                 # 官方规范中文插件介绍
│   └── en.json                 # 官方规范英文插件介绍
├── src/
│   ├── index.js                # Host 端插件入口 (生命周期注入 & 资源清理)
│   ├── client.js               # Client 端核心模块 (底栏双账轨胶囊、入口切换、Key 桥接)
│   ├── credentials.js          # 统一凭据中枢 (跨进程、别名兼容与自动对齐)
│   ├── patch-engine.js         # 纯原生零依赖 Patch 增量合并引擎 (保留注释与用户provider)
│   ├── tool.js                 # 大模型 Tool Calling 原生技能注入引擎 (生图/视频/任务续查/本地文件)
│   ├── local-files.js          # 白名单本地目录与只读文件读取 (含 .docx/图片垫图)
│   ├── video-protocol.js       # 视频生成端点与轮询状态/错误提取协议工具
│   ├── host-compat.js          # DSH 0.2.x / 0.3.x 兼容适配层
│   ├── parser.js               # 智能模型元数据解析引擎
│   ├── updater.js              # L3 可信增量自更新器 (校验 + 备份回滚)
│   ├── update-client.js        # 更新卡片状态与摘要纯函数
│   ├── history.js              # 本地生成历史磁盘管理
│   ├── video-history.js        # 视频任务未完成筛查与合并策略
│   └── sync.js                 # Cordis 配置安全合并器 (消除 TDZ 与进程误杀)
├── tests/                      # 离线单元测试与产物静态审计套组
├── scripts/
│   ├── build-client.cjs        # esbuild 双阶段客户端打包与静态审计脚本
│   ├── safe_install.cjs        # 官方标准安全增量合并安装器
│   ├── release.cjs             # 自动化 GitHub Release 发布工具
│   └── publish_to_github.cjs   # 基于 GitHub REST API 的免 Git CLI 发布引擎 (带脱敏审计)
├── cordis.patch.yml            # 官方 Bundle 补丁定义
├── icon.svg                    # 官方规范矢量图标
└── package.json                # 插件元数据与依赖定义 (v2.5.74)
```

---

## 兼容性与更新说明

- **v2.5.74 DSH `0.3.0-rc.5` / `0.4.0-rc.1` 适配与遗留修复**：新增顶层 `engines.dsh`（`>=0.2.2-rc.2 <0.5.0-0`，同步镜像 `dsh.engines.dsh`）对齐宿主 `plugin-compatibility.ts` 读取路径，并在 `0.3.0-rc.5` / `0.4.0-rc.1` CLI/Web 与 WineToken 网关实测通过；合入远端 `v2.5.73` 的 `hy4.1-flash` 基线更新（下架 `hy4-flash`）；更新 `build-client.cjs` `SEED_WORDS` 为新版 `@deepseek-ai/dsh-client-*`；`sync.js` `User-Agent` 改为动态版本；修正 `winetoken_generate_video` 兜底报错前缀为 `AI 视频生成失败:`。
- **v2.5.72 升级弹窗交互与回执体验修复**：修复状态文件缺失时 `stale-command` 静默无回执问题（补跑 `checkAndUpdate` 并回写 `updateResult` 与提示文案）；更新进行中禁用点击遮罩/关闭按钮防误关进度条；安装完成或刷新状态时保留弹窗与胶囊「重载」徽标（`checkAndUpdate` 对刚完成回执保留 30 秒宽限），避免 100% 提示一闪而没。
- **v2.5.71 模型切换与 0.3.x 升级弹窗彻底修复**：下架 `gemini-4-hydrogen` 并上架 `gemini-4-helium`（1M 上下文 / 65536 最大输出 / 图文 / 三档思考）；修复 DSH `0.3.x` 沙箱升级弹窗空指针、`createPortal` 全屏居中、`async requestUpdate`、安装进度条与终态回执轮询、`src/config.json` 打包排除；国内加速镜像切换至 `gh-proxy.com`。
- **v2.5.70 上架 Kimi K3.2 Flash**：离线基线三处（src/parser.js / src/patch-engine.js / cordis.patch.yml）同步新增 1M 上下文 Flash 模型，双树测试全绿
- **v2.5.70 精简内置创作工坊与画布**：彻底移除左侧「创作工坊」入口、`HostedCanvasPage`、`StudioPage`、13 个 `canvas-*.js` 与 `winetoken_canvas_*` 工具，客户端包体大幅瘦身（无限画布能力已独立迁移至 BeefTV 外部插件方案）；完整保留 5 个对话原生工具（`winetoken_generate_image`、`winetoken_generate_video`、`winetoken_get_video_task`、`winetoken_list_dir`、`winetoken_read_file`）、模型动态同步、双账轨胶囊及 L3 自更新。
- **DSH 0.3.0 已放行 & 0.4.0-rc.1 适配核验**：顶层 `engines.dsh`（及镜像字段 `dsh.engines.dsh`）已修正为 `>=0.2.2-rc.2 <0.5.0-0`——DSH `0.3.x`/`0.4.x` 的 `plugin-compatibility.ts` 仅读取顶层 `engines.dsh`；已在 DSH `0.3.0-rc.2` 真机验收通过，并已完成 `0.3.0-rc.5` 与 `0.4.0-rc.1` 上游源码静态兼容性对比核验（`0.4.0-rc.1` 暂待真机启动验收）。`0.2.x` 仍可安装；注：DSH `>=0.2.3-alpha.1` 的 CLI/源码运行要求 Node.js `>=24.22.3`（或 `>=26.13.1`），桌面端自带运行时不受影响。后续若宿主升级移除 `remote.<ns>` 旧键名过渡兼容，请先更新插件或用官方 `dsh-upgrade-plugin` 技能引导修复已安装插件。
- **可信一键更新（从下一版起生效）**：插件开机与每 4 小时只读检查新版本，状态写入 `~/.dsh/storages/`；有更新时底部胶囊显示「新」徽标并弹出更新卡片，可选[立即更新][稍后][忽略本版本]。仅点击后立即下载 Release 包与 `checksums.txt`，SHA-256 校验通过且备份后才逐文件安装，失败回滚，完成后需重载窗口生效。
- **音频模型不在插件内展示**：站内与 API 照常提供语音合成/转写服务，插件目录与价格显示不再出现音频模型。
- **v2.5.66 内置一键更新修复**：此前胶囊「新」徽标与弹窗存在但点「立即更新」必然失败、国内网络检测不到新版。本版下载源改指与校验同源的 Release 包、302 白名单跟随官方 CDN 并切换备用镜像、版本检测新增 releases/latest 跳转回退、发布包补齐 scripts/ 并纳入自更新白名单、新版检测自动弹窗（每版本每会话一次）。
- **v2.5.65 生图默认模型修复与价格对齐**：用户未指定生图模型时不再误选付费模型——模型清单与站内实时价格已内置 AI 工具提示词（禁止留空自动选用、未指定显式用限免 sensenova-u1.6-lite、选型前报备价格）；静态价格表对齐线上价，无价格时显示「价待确认」；对话生图 quality 参数已透传生效。
- **v2.5.64 下架失效模型 muse-ember-1.1**：上游免费腿 2026-12-16 15:59 截止，东京测活连续 502（渠道 #48 上游错误）；服务端 abilities/models 与 manifest 清单已移除，插件离线基线三处同步移除，双树测试全绿，其他模型与路由顺序不变。
- **v2.5.62 NB3 带参考图生图修复**：站内无限画布与原生工坊同步放开 `nano-banana-3` 带参考图生成——此前画布把 nano 模型走错上行协议（multipart edits）导致带图必失败、原生侧仅认 nano-banana-2.1；现三端统一走 generations JSON + `images:[{url}]` 口径，画质映射与 2.1 一致。`nano-banana-2.1` 继续在售，存量会话不受影响。
- **v2.5.60 视频取片修复**：视频轮询窗口 900 秒（≥10 分钟）覆盖长渲染；等待超时不再当失败——生成工具返回带任务号与 `pending=true`，新增只读续查工具 `winetoken_get_video_task` 按任务号取成片（不扣费、可反复查）；创作工坊历史双源合并落盘记录并自动回填成片链接，超时不删、可找回；状态识别覆盖 FAILURE/嵌套 SUCCESS/result_url 等形态，失败终态速报不再空转。
- **v2.5.59 openpangu 输出 384K→64K 压缩阈值修复**：`openpangu-2.1-pro` 原按 384K 输出登记，宿主压缩阈值仅余 524288-393216-65536=65536，会话 68K 即触发死循环压缩；改为 64K 输出后阈值回到 458752。插件基线三处（`src/parser.js` 精确规格库 / `src/patch-engine.js` 内存兜底 / `cordis.patch.yml` 宿主清单）双树同步，服务端 Manifest 同步，DeepSeek 384K 等相邻基线不受影响。
- **v2.5.58 画布计价引擎下线**：创作工坊已由站内无限画布替换，旧工坊画布计价引擎（canvas-pricing）随旧工坊一并下线，插件内不再展示模型价格徽标；服务端 Manifest 同步移除生图/生视频 cost 族价格字段，实际扣费以服务端计费为准。

---

## 开源许可证

本项目基于 [MIT License](LICENSE) 开源发布。
