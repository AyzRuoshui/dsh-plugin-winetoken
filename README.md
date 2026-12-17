# DeepSeek Harness (DSH) - WineToken 原生聚合插件

[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-v0.2.2--rc.2-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![Version](https://img.shields.io/badge/version-2.5.66-green.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![GitHub Release](https://img.shields.io/github/v/release/AyzRuoshui/dsh-plugin-winetoken)](https://github.com/AyzRuoshui/dsh-plugin-winetoken/releases)

专为 **DeepSeek Harness (dsh) 桌面客户端** 打造的原生官方规范增强插件。仅需配置 WineToken API Key，即可一键将全平台真实上架的精选推理模型（王者荣耀灵宝、GLM-5、Kimi、MiniMax、SenseNova、DeepSeek-V4 等）无缝导入 Harness，并在对话界面底部状态栏原生呈现双账轨（钱包永久余额与周期套餐配额）高精度进度监控与创作工坊。

---

## 核心特性

- **官方标准插件 Bundle 规范**：
  - 严格遵循 Harness 官方 Bundle 规范（`dsh.bundle.patch` 与 `dsh.client`）；
  - 配备完整的国际化元数据（`locale/zh.json`、`locale/en.json`）与纯矢量 SVG 图标；
  - **原生陈列于左侧边栏「插件」中心**，支持在界面中查看详情、启用与管理。
- **现代化 AI 漫剧画布创作工坊 (Comic Canvas Studio)**：
  - **无限视口漫游 (LibTV 对标)**：Ctrl+滚轮/触控板捏合定点缩放 (20%~300%)、滚轮/Shift+滚轮/Space/中键多通道平移、V/H 工具状态机、`Ctrl+0` 一键适应画布总览全部内容；
  - **专业选择集**：橡皮筋框选多选、Shift 加减选、多选批量移动（单次手势单快照）与批量删除、`Ctrl+A` 全选、对齐参考线自动吸附；
  - **万物皆节点 (节点工作流)**：生成图自动作为独立图片节点落画布并连线到源分镜（提示词随节点保存）、通用图片/文本节点、`Tab`/双击空白新建节点菜单、`Ctrl+L` 连线模式与绿色锚点拖出连线、连线可选中删除；
  - **复制三件套**：`Ctrl+D` 复制节点和连线、`Alt+拖动` 克隆节点、`Ctrl+Alt+拖动` 创建副本（保留对外连线）；
  - **组织力**：`Ctrl/Alt+G` 成组 / 解组 / 合并分镜组（组虚线底框 + 成员随动）、`Alt+Shift+F` 整理画布（组波段自动布局 + 适应视图）、`Ctrl+F` 节点搜索（镜号/提示词/台词/角色名/组名定位居中）、AABB 视口虚拟化支撑百卡长画布；
  - **AI 剧本拆镜自动铺图**：粘贴剧本文本一键调用对话模型结构化拆解为分镜卡阵列（含景别/提示词/台词），自动铺上画布；
  - **角色 DNA 锚定**：多角色资产库与参考图绑定，彻底解决跨分镜人物“换脸”与画风漂移问题；
  - **WAL 异步任务队列**：引入 Write-Ahead Log 本地离线任务队列与三级水合保活机制，彻底解决切 Tab 或刷新丢图丢状态问题；
  - **撤销/重做堆栈**：基于命令模式实现 30 步动作栈（覆盖节点/连线/组），支持全局 `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`；
  - **画布快捷键速查面板与五步新手引导**：工具栏「快捷键」弹层四栏速查，交互完全对标 LibTV；
  - **条漫长图自适应导出**：离屏 Canvas 渲染导出高清条漫，台词对白多行自适应折行断句，杜绝溢出重叠。
- **左侧导航栏原生「创作工坊」与 Tool Calling 技能体系**：
  - 无缝接入主导航栏，拥有独立全功能生图与生视频工作空间；
  - **原生大模型工具调用 (Tool Calling)**：大模型在对话中可直接调用工坊生图与视频技能，支持会话级滑动窗口熔断保护与本地垫图自动 Base64 管道；
  - **全链路真实视频生成**：工坊视频模式直连云端网关，支持 MiniMax-H3 与 Grok 视频模型异步长轮询与实时进度展示；
  - **前置余额校验与受控并发**：批量生成前自动校验账户总可用额度，采用受控并发池（Concurrency Limit=2）杜绝瞬时击穿。
- **对话底部状态栏原生资产展示 (双账轨引擎)**：
  - 无缝接入状态栏（`data-composer-dock`），样式与官方风格深度契合；
  - 严格隔离“套餐限时配额”与“钱包永久资产”，30 秒定时静默轮询，点击胶囊可随时手动刷新；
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
     https://ghproxy.net/https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/v2.5.66.tar.gz
     ```
   - **GitHub 官方直链**：
     ```text
     https://github.com/AyzRuoshui/dsh-plugin-winetoken/archive/refs/tags/v2.5.66.tar.gz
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
│   ├── client.js               # Client 端核心模块 (状态栏胶囊、工坊、AI漫剧画布)
│   ├── credentials.js          # 统一凭据中枢 (跨进程、别名兼容与自动对齐)
│   ├── patch-engine.js         # 纯原生零依赖 Patch 增量合并引擎 (保留注释与用户provider)
│   ├── canvas-storage.js       # 漫剧画布独立持久化存储驱动 (原子双写双备份)
│   ├── canvas-job-queue.js     # WAL 预写日志异步任务队列驱动 (防切Tab丢图)
│   ├── canvas-math.js          # 画布数学计算工具 (贝塞尔曲线、网格磁吸、文本折行)
│   ├── canvas-history.js       # 命令模式 30 步撤销/重做堆栈 (Undo/Redo)
│   ├── tool.js                 # 大模型 Tool Calling 原生技能注入引擎 (带熔断器与尺寸智能对齐)
│   ├── parser.js               # 智能模型元数据解析引擎
│   ├── updater.js              # 安全版本检查器 (只读检查无覆写)
│   ├── history.js              # 本地画廊创作历史库管理
│   └── sync.js                 # Cordis 配置安全合并器 (消除 TDZ 与进程误杀)
├── tests/
│   ├── canvas-math.test.js     # 画布几何计算与长文本折行单元测试
│   ├── canvas-storage.test.js  # 本地工程原子落盘与恢复测试
│   ├── canvas-job-queue.test.js# WAL 异步任务状态机测试
│   ├── circuit-breaker.test.js # 会话级熔断器状态机测试
│   ├── credentials.test.js     # 凭据别名解析与换行符防御测试
│   ├── patch-engine.test.js    # 零依赖增量合并与注释保留测试
│   ├── image-size.test.js      # 图像尺寸 32 倍数智能对齐测试
│   └── sync-security.test.js   # 凭据安全与防误杀单元测试
├── scripts/
│   ├── safe_install.cjs        # 官方标准安全增量合并安装器
│   ├── release.cjs             # 自动化 GitHub Release 发布工具
│   └── publish_to_github.cjs   # 基于 GitHub REST API 的免 Git CLI 发布引擎 (带脱敏审计)
├── cordis.patch.yml            # 官方 Bundle 补丁定义
├── icon.svg                    # 官方规范矢量图标
└── package.json                # 插件元数据与依赖定义 (v2.5.66)
```

---

## 兼容性与更新说明

- **DSH 0.3.0 已放行**：本版 `engines.dsh` 为 `>=0.2.2-rc.2 <0.4.0-0`，已在 DSH 0.3.0-rc.2 真机验收通过（装载与 v03 形态探测、对话模型在线同步、付费工具硬校验、Key 存读与钱包收敛、站内画布握手注入与数据隔离、创作工坊与历史回退）。0.2.x 仍可安装；宿主后续 0.3.x 小版本如遇接口变化，请先更新插件或用官方 `dsh-upgrade-plugin` 技能引导修复已安装插件。
- **创作工坊已替换为站内无限画布**：创作工坊入口默认内嵌 `https://canvas.winetoken.asia`，自动注入站内 Key 与 baseUrl（优先 postMessage 一次性 nonce 握手，Key 不进 URL 明文）。加载失败时给出提示与重试，不白屏；工坊内可一键切回旧版原生工坊（回退开关，默认画布）。
- **画布数据与网页版不互通**：站内画布的工程、节点、历史保存在画布服务端，与直接访问网页版 `canvas.winetoken.asia` 的账户数据互不相通，请在站内画布内统一管理。
- **可信一键更新（从下一版起生效）**：插件开机与每 4 小时只读检查新版本，状态写入 `~/.dsh/storages/`；有更新时底部胶囊显示「新」徽标并弹出更新卡片，可选[立即更新][稍后][忽略本版本]。仅点击后立即下载 Release 包与 `checksums.txt`，SHA-256 校验通过且备份后才逐文件安装，失败回滚，完成后需重载窗口生效。**v2.5.55 本身仍需按上方地址手动安装一次**。
- **音频模型不在插件内展示**：站内与 API 照常提供语音合成/转写服务，插件目录、价格显示与创作工坊不再出现音频模型。
- **v2.5.66 内置一键更新修复**：此前胶囊「新」徽标与弹窗存在但点「立即更新」必然失败、国内网络检测不到新版。本版下载源改指与校验同源的 Release 包、302 白名单跟随官方 CDN 并切换备用镜像、版本检测新增 releases/latest 跳转回退、发布包补齐 scripts/ 并纳入自更新白名单、新版检测自动弹窗（每版本每会话一次）。
- **v2.5.65 生图默认模型修复与价格对齐**：用户未指定生图模型时不再误选付费模型——模型清单与站内实时价格已内置 AI 工具提示词（禁止留空自动选用、未指定显式用限免 sensenova-u1.6-lite、选型前报备价格），工坊/画布/AI 工具三处默认选择器改认限免标记并显式优先限免模型；静态价格表对齐线上价（flare ¥0.05/张、sunburst ¥0.10/张），无价格时显示「价待确认」；对话生图 quality 参数已透传生效。
- **v2.5.64 下架失效模型 muse-ember-1.1**：上游免费腿 2026-12-16 15:59 截止，东京测活连续 502（渠道 #48 上游错误）；服务端 abilities/models 与 manifest 清单已移除，插件离线基线三处同步移除，双树测试全绿，其他模型与路由顺序不变。
- **v2.5.62 NB3 带参考图生图修复**：站内无限画布与原生工坊同步放开 `nano-banana-3` 带参考图生成——此前画布把 nano 模型走错上行协议（multipart edits）导致带图必失败、原生侧仅认 nano-banana-2.1；现三端统一走 generations JSON + `images:[{url}]` 口径，画质映射与 2.1 一致。`nano-banana-2.1` 继续在售，存量会话不受影响。
- **v2.5.60 视频取片修复**：视频轮询窗口 900 秒（≥10 分钟）覆盖长渲染；等待超时不再当失败——生成工具返回带任务号与 `pending=true`，新增只读续查工具 `winetoken_get_video_task` 按任务号取成片（不扣费、可反复查）；创作工坊历史双源合并落盘记录并自动回填成片链接，超时不删、可找回；状态识别覆盖 FAILURE/嵌套 SUCCESS/result_url 等形态，失败终态速报不再空转。
- **v2.5.59 openpangu 输出 384K→64K 压缩阈值修复**：`openpangu-2.1-pro` 原按 384K 输出登记，宿主压缩阈值仅余 524288-393216-65536=65536，会话 68K 即触发死循环压缩；改为 64K 输出后阈值回到 458752。插件基线三处（`src/parser.js` 精确规格库 / `src/patch-engine.js` 内存兜底 / `cordis.patch.yml` 宿主清单）双树同步，服务端 Manifest 同步，DeepSeek 384K 等相邻基线不受影响。
- **v2.5.58 画布计价引擎下线**：创作工坊已由站内无限画布替换，旧工坊画布计价引擎（canvas-pricing）随旧工坊一并下线，插件内不再展示模型价格徽标；服务端 Manifest 同步移除生图/生视频 cost 族价格字段，实际扣费以服务端计费为准。

---

## 开源许可证

本项目基于 [MIT License](LICENSE) 开源发布。
