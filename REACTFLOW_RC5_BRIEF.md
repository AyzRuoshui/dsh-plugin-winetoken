# 计划任务简报：漫剧画布 React Flow 换引擎 + DSH 0.2.2-rc.5 适配审计

站长 2026-11-19 拍板：**放弃现有手写漫剧画布，画布引擎换成开源的 React Flow（@xyflow/react，MIT）**；同时审计插件对 DSH 最新版 0.2.2-rc.5 的适配需求。本单是 **plan 模式：只做只读审计与实施计划，禁止修改任何工程代码**。计划写到 `~/.opencode/plan/REACTFLOW_RC5_PLAN.md`。

## 背景事实（已核实，可直接引用）

- 现有画布：`src/client.js` 内的画布层 + 12 个 `src/canvas-*.js` 模块（assets/export/history/job-queue/math/minimap/nodes/pricing/project-store/prompts/state/storage/video）。v2.4.1 刚发布（测试 131/131），但站长决定整体换引擎，不再在手写画布上打补丁。
- 参考实现：ZeroLu/open-canvas（MIT，LibTV 类开源画布）经核查其画布底座就是 `@xyflow/react`；它本体是 Next.js 全栈应用，只能作节点设计与图模型参考，不能整搬。tldraw 已排除（生产环境需付费许可证）。
- 保留范围（站长口径）：画布层全弃；**生成链（图片/视频生成调用、双账轨计费）、资产库数据与功能、模型清单（服务器 Manifest 热更新）、价格模块（canvas-pricing.js 的明码标价逻辑）保留复用**。若审计发现某项保留不可行，在计划中明确指出并给替代方案，不要默默扩大弃置范围。
- DSH 现状：插件声明 `dsh.engines.dsh: >=0.2.2-rc.2`，2026-11-12 做过 rc.2 适配（`src/index.mjs` ESM 入口 + 条件 exports、`ctx.configEditor.edit()` 优先）。DSH 最新 **dsh-v0.2.2-rc.5 发布于 2026-11-18**；rc.3 = 2026-11-13，rc.4 = 2026-11-17（GitHub deepseek-ai/deepseek-harness releases 可查）。0.2.2 系列已知大变更：Cordis 升 4.1.0、Session Projection 注册改异步、Node 最低 24.9、PTC 工具执行拆分。

## Part A：React Flow 换引擎实施计划（必须逐项给出文件/行级证据）

1. **现状盘点**：逐个模块判定 替换 / 保留 / 改造 —— client.js 中画布层（视口、拖拽、缩放、SVG 连线层、选区、小地图、节点渲染）与业务层的边界在哪；12 个 canvas-*.js 逐个给结论与理由。
2. **React 来源与打包**：现行 client.js 的 React 从哪来（DSH 宿主提供？全局？自带？h() 助手出处），决定 @xyflow/react 能否共用同一 React；DSH 客户端 `exports["./client"]` 的加载机制允许什么形态的文件；给出打包方案（esbuild 将 @xyflow/react 打成随插件发布的单文件？入口怎么挂接？package.json 的 files/exports 要改什么）。允许在 /tmp throwaway 目录里实际 npm install @xyflow/react 验证体积与 API（禁止改动工程目录的 package.json / node_modules）。
3. **版本与体积**：选定 @xyflow/react 版本（v12.x 最新），列 React peer 范围、打包后体积（实测，min+gzip），以及它的 CSS 交付方式（样式表如何随插件走）。
4. **归属徽章**：React Flow 默认带 "Powered by React Flow" attribution，其条款要求商用去徽章需 Pro 订阅 —— 计划中明确标注此点与可选处理（保留徽章 / 其他），供站长决策，不要擅自决定去除。
5. **节点与边映射**：现有节点种类（角色卡、分镜卡、自由图片/视频/文本生成节点、分组）→ React Flow 自定义节点的映射设计；端口（Handle）设计；边驱动生成输入（canvas-nodes.js 的全能参考注入规则：0 图文生视频 / 1 图首帧 / ≥2 图全能参考、上游文本拼接）作为数据层逻辑如何在新引擎上原样保留。
6. **存储迁移**：现有工程格式（characters[] / panels[] / canvasItems[] / groups[] + edges[]）→ React Flow nodes/edges 的一次性转换方案；旧工程必须能打开（转换器 + 读取兼容），若某类数据无法迁移要明确列出。
7. **功能对齐清单**：对 v2.4.1 画布逐项标注 去向 —— 底部工具栏、16 个专业预设、价格徽章、资产库 S1–S4（命名/分类/标签筛选/后处理派生）、小地图、撤销历史、导出：分别由 React Flow 原生提供 / 在新引擎上重做 / 弃置（给理由）。
8. **测试策略**：现有 canvas 相关测试哪些保留、哪些重写；新增哪些契约测试（重点：存储转换、边注入规则、节点映射）。
9. **分期与回滚**：能否一版到位（v2.5.0），还是分期；旧画布是否留开关回滚；每期交付物与验收标准。

## Part B：DSH 0.2.2-rc.5 适配审计

1. 用 GitHub API 拉 rc.3 / rc.4 / rc.5 的 release notes 全文，逐条筛出触及插件面的变更（拉不到就如实写明，禁止猜测）。
2. 枚举插件实际用到的宿主面：package.json 的 dsh.engines / exports / client inject（`@deepseek-ai/dsh-client-ui-conversation`）、src/index.mjs 与 index.js 用到的全部 Cordis API、ctx.configEditor.edit()、cordis.patch.yml 补丁机制、updater.js、sync.js 的宿主调用。
3. 逐项裁定：不受影响 / 需要改（写清改法）/ 需真机验证（写清验证步骤）；最后给 engines 范围建议（维持 >=0.2.2-rc.2 还是抬下限）。

## 交付要求

- 计划文件：`~/.opencode/plan/REACTFLOW_RC5_PLAN.md`，结构 = Part A 九节 + Part B 三节 + 总工期/风险清单。
- 全程只读：不改工程任何文件（计划文件除外）；结束时在计划末尾声明「本单未修改工程代码」。
- 零 Emoji；结论必须有证据（文件路径、行号、实测数字、release note 原文摘录），不许凭印象断言。
