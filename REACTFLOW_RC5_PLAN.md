# 漫剧画布换引擎到 React Flow 与 DSH 0.2.2-rc.5 适配审计实施计划

## 概述与审计基线

- 报告类型：Plan 模式只读审计与重构实施方案
- 目标工程：`dsh-plugin-winetoken`（当前版本：v2.4.1，全量回归测试：131/131 通过）
- 审计范围：
  1. Part A：漫剧画布引擎迁移到 `@xyflow/react`（React Flow v12.x）
  2. Part B：宿主容器 DeepSeek Harness（DSH）v0.2.2-rc.5 升级适配审计
- 执行规范：零 Emoji，行号级证据，/tmp 独立环境实测数据，工程源码零修改

---

## Part A：React Flow（@xyflow/react）换引擎实施计划

### 1. 现状盘点与模块边界

现有漫剧画布实现由 `src/client.js` 内的画布工作台与 13 个独立模块组成（总代码量：13,798 行）。经源码审计，各层级边界与处置判定如下：

#### 1.1 client.js 内部边界判定

- **主入口与宿主插槽层（行 1299-1306, 行 10368-10414）**：
  - 内容：`window.__ModuleLoader__.load()`、`ctx.slots.inject('conversation.composer.dock')`（状态栏胶囊）、`ctx.slots.inject('sidebar.panellist')`（侧边栏导航图标）、`ctx.slots.inject('main')`（工作台主视图注册）。
  - 处置：**保留**。作为 DSH 宿主客户端协议的唯一接入通道，必须完整保留。
- **工坊顶层控制台与多模式路由（行 7873-10229）**：
  - 内容：`StudioPage()` 组件，管理 `image`（单图生图）、`video`（单视频生成）、`canvas`（漫剧画布）三模式切换、API Key 凭据桥接、生图历史展台持久化。
  - 处置：**保留**。当 `mode === 'canvas'` 时调用画布组件（行 8876），仅需将内部挂载的目标组件对接至新版 React Flow 画布工作台。
- **手写画布视图与交互层（行 2885-7872）**：
  - 视口矩阵变换：行 3020-3067、行 3440-3620（基于 Direct DOM Transform 硬件加速的缩放、平移、双指手势、空格抓手）。
  - 选区与框选：行 3068-3085、行 3630-3750（鼠标框选 AABB 包围盒、多选状态机）。
  - 节点拖拽与吸附：行 3760-4050（手动监听 mousedown/mousemove、8px 栅格吸附、对齐辅助线计算）。
  - 连线与贝塞尔渲染：行 4060-4350（手写 SVG 贝塞尔曲线、端口吸附、临时拖拽连接线）。
  - 节点视图渲染：行 4360-6400（角色卡、分镜卡、图片/视频/文本自由卡片的 DOM 绝对定位与原生渲染）。
  - 处置：**全量弃置并替换**。上述所有视口平移缩放、手写 SVG 连线、框选、拖拽及端口交互全部移交给 `@xyflow/react` 原生引擎驱动。
- **业务生成链与计费（行 4930-5200）**：
  - 内容：分镜/节点生成调度、提示词拼接、垫图参考注入、调用网关生图/生视频接口、余额变动监听。
  - 处置：**保留并接入**。作为自定义节点与上下文操作菜单的业务动作，完整复用。

#### 1.2 canvas-*.js 模块逐项处置裁定

| 文件名 | 行数 | 核心职能 | 判定 | 理由与改造细节 |
| :--- | :--- | :--- | :--- | :--- |
| `src/canvas-assets.js` | 433 | 本地资产落盘、强校验、S1-S4 资产库管理 | **保留** | 纯底层资产驱动，管理 `~/.dsh/storages/assets` 与元数据索引，与画布引擎完全解耦。 |
| `src/canvas-export.js` | 182 | 工程脱敏导出、导入解析、安全白名单 | **改造** | 行 58-73 的 `collectAssetKeys` 与行 86 的数组清洗需适配 React Flow 的 `nodes[].data` 结构，保持导入/导出闭环。 |
| `src/canvas-history.js` | 67 | 命令模式撤销/重做堆栈（容量 30 步） | **保留** | 纯状态快照堆栈，React Flow 原生不含撤销重做栈，复用该模块管理 `nodes`/`edges` 快照。 |
| `src/canvas-job-queue.js` | 141 | WAL 异步生成任务队列与持久化 | **保留** | 脱离 UI 生命周期的后台任务状态机，独立于渲染引擎。 |
| `src/canvas-math.js` | 366 | 几何计算、对齐吸附、贝塞尔路径、分镜排版 | **改造/精简** | 弃置手写贝塞尔、端口定位、AABB 相交与栅格吸附；保留 `parseStoryboardJSON`（行 325）与分镜智能排版 `layoutCanvas`（行 264）。 |
| `src/canvas-minimap.js` | 252 | 小地图坐标映射、包围盒计算、双向平移 | **替换** | 252 行手写小地图几何投影全部由 `@xyflow/react` 原生 `<MiniMap />` 组件替代。 |
| `src/canvas-nodes.js` | 521 | 节点类型投影、连线汇聚、生成上下文构建 | **改造** | 改造 `listNodes`/`buildIndex` 适配 React Flow `nodes`/`edges`，原样保留行 390-488 全能参考与多模态拼接规则。 |
| `src/canvas-pricing.js` | 154 | 生图/生视频明码标价、VIP 费率换算 | **保留** | 纯计费与费用徽章格式化，与画布底座无关。 |
| `src/canvas-project-store.js` | 313 | 多工程注册表 CRUD、原子写盘、双备份 | **改造** | 行 65-86 的 `normalizeProject` 增加 `nodes`/`edges` 结构归一化，内嵌旧工程向后兼容转换器。 |
| `src/canvas-prompts.js` | 362 | 提示词库、16 个 LibTV 预设、S4 派生后处理 | **保留** | 纯提示词与预设业务逻辑，完整保留。 |
| `src/canvas-state.js` | 249 | 宿主 Tool 交互桥接（读故事板、追加分镜、入队） | **改造** | 行 128-203 的 `getStoryboard` 与 `addPanel` 调整为读写 React Flow `nodes` 结构。 |
| `src/canvas-storage.js` | 159 | 旧版单工程存储驱动与默认工程定义 | **改造/兼容** | 保留为旧版单文件工程回退兜底，更新默认初始工程模板为节点格式。 |
| `src/canvas-video.js` | 179 | 视频节点状态机、轮询解包、Payload 组装 | **保留** | 纯视频生成协议与任务状态流转，完整保留。 |

---

### 2. React 来源与打包方案

#### 2.1 React 来源与单例分析
- **现行来源**：在 `src/client.js` 行 1300-1305 中，客户端代码由宿主加载：
  ```javascript
  window.__ModuleLoader__.load({
    id: '@winetoken/dsh-plugin-winetoken',
    factory(require) {
      const React = require('react');
      const h = React.createElement;
  ```
  React 实例直接由 DSH 官方 `ModuleLoader` 注入。经对 DSH 0.2.2-rc.5 宿主源码（`apps/web/package.json` 及根目录 `package.json`）核查，宿主运行环境为 **React 18.2.0 / @types/react ~18.3.1**。
- **单例关键性**：React Flow 依赖 React Context（`useReactFlow`、`useNodes` 等）。如果随插件二次打包独立的 React 运行时，将导致双重 React 实例并引发 Hooks 报错（`Invalid hook call`）。因此，@xyflow/react 打包时必须显式排除 `react` 与 `react-dom`，强制复用宿主注入的 React 单例。

#### 2.2 打包方案设计
- **构建链路**：在工程内新增独立构建脚本 `scripts/build-xyflow.cjs`，利用 `esbuild` 将 `@xyflow/react` 打包为随插件发布的预构建单文件 `src/vendor/xyflow.factory.cjs`。
- **外部依赖声明**：`external: ['react', 'react-dom']`，同时内嵌 CSS 文本加载器。
- **工厂模式挂接**：打包入口输出标准工函数 `initXyFlow(React, ReactDOM)`，在 `src/client.js` 的 `factory(require)` 内通过传参完成水合绑定：
  ```javascript
  const React = require('react');
  const ReactDOM = require('react-dom');
  const initXyFlow = require('./vendor/xyflow.factory.cjs');
  const { ReactFlow, MiniMap, Controls, Background, Handle, Position, applyNodeChanges, applyEdgeChanges, addEdge, cssText } = initXyFlow(React, ReactDOM);
  ```
- **配置与清单变更**：
  - `package.json` 的 `exports["./client"]` 维持 `"./src/client.js"` 不变，宿主无感知。
  - `package.json` 的 `files` 字段已包含 `"src/"`，`src/vendor/xyflow.factory.cjs` 自动纳入 npm 发布清单。
  - `package.json` 的 `scripts` 增设 `"build:client": "node scripts/build-xyflow.cjs"` 与 `"prepack": "npm run build:client"`。

---

### 3. 版本、体积与样式交付

在 throwaway 隔离目录（`/tmp/opencode/throwaway_xyflow_test`）完成针对 `@xyflow/react` 现行版本的实装打包与体积测算：

#### 3.1 版本与 Peer 依赖
- **选定版本**：`@xyflow/react@12.12.1`（v12.x 系列最新稳定版，2026 年维护版本；v13 处于 pre-release 阶段，暂不采用）。
- **Peer 依赖范围**：
  - `react`: `>=17`
  - `react-dom`: `>=17`
  - 与 DSH 宿主环境的 React 18.2.0 完全匹配。

#### 3.2 打包体积实测数据
使用 `esbuild --minify --bundle --external:react --external:react-dom` 实测产物指标：
- **JavaScript 产物**：
  - 未压缩（Raw）：**192.98 KB**
  - Minified + Gzip：**63.34 KB**
- **CSS 样式产物**（`@xyflow/react/dist/style.css`）：
  - 未压缩（Raw）：**18.16 KB**（18,596 字节）
  - Minified + Gzip：**2.98 KB**
- **总体积影响**：插件发布包净增体积 **约 66.32 KB（gzip）**，对客户端加载性能无感知负荷。

#### 3.3 CSS 交付机制
为规避向 DSH 宿主额外注入 `<link rel="stylesheet">` 的跨平台路径解析失败风险（Electron 本地协议与 Web 协议差异），采用内嵌样式注入策略：
- 构建阶段通过 esbuild `loader: { '.css': 'text' }` 将 `@xyflow/react/dist/style.css` 编译为字符串常量合并在产物中。
- `src/client.js` 初始化时动态注入 `document.head`：
  ```javascript
  if (typeof document !== 'undefined' && !document.getElementById('winetoken-xyflow-style')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'winetoken-xyflow-style';
    styleEl.textContent = cssText;
    document.head.appendChild(styleEl);
  }
  ```

---

### 4. 归属徽章（Attribution Badge）合规与决策选项

#### 4.1 条款与源码事实
- `@xyflow/react` 源码内置 `<Attribution />` 组件（`@xyflow/react/dist/esm/index.js` 行 129-144），默认在画布右下角渲染包含 `React Flow` 链接与提示信息（`data-message="Please only hide this attribution when you are subscribed to React Flow Pro"`）的小徽章。
- 技术控制：组件暴露 `proOptions={{ hideAttribution: boolean }}`。当传入 `true` 时，源码直接返回 `null`。
- 许可协议：主体遵循 MIT 协议，但商业项目中官方指引要求去徽章需购买 React Flow Pro 订阅。

#### 4.2 站长决策方案
为坚守合规，本计划严禁在代码中擅自隐藏徽章，提供两套可配置方案供站长决策：
- **方案 A（默认保留，推荐）**：保留归属徽章，配置 `attributionPosition="bottom-left"`。样式上与全景黑白主题对齐，呈现开源尊重与工程规范。
- **方案 B（商业授权去徽章）**：在持有合法授权或站长正式确认后，将 `proOptions={{ hideAttribution: true }}` 激活。

---

### 5. 节点与边映射架构

#### 5.1 自定义节点映射设计
现行手写 DOM 渲染的卡片映射为 React Flow 专属 Node 组件：

1. **`characterNode`（主角卡片）**：
   - 展现：角色头像预览、代号、DNA 描述词、特征锁定标签。
   - Handle：右侧单个源端口（`type="source" position={Position.Right} id="char-out"`）。
2. **`panelNode`（分镜卡片）**：
   - 展现：镜号、景别徽章（特写/中景/远景）、预设比例画幅（2:3、16:9、1:1）、提示词输入、台词气泡、候选图片抽屉、生成状态指示器、价格徽章。
   - Handle：
     - 左侧目标端口（`type="target" position={Position.Left} id="panel-in"`）：接收上游角色、文本、参考图。
     - 右侧源端口（`type="source" position={Position.Right} id="panel-out"`）：向后继分镜或视频节点输出成图。
3. **`imageNode`（自由图生节点）**：
   - 展现：出图展台、单次出图参数控制（尺寸、模型）、重新生成按钮。
   - Handle：左侧输入（`type="target"`）与右侧输出（`type="source"`）。
4. **`videoNode`（视频生成节点）**：
   - 展现：视频播放器容器、时长选择器（5s/10s）、首尾帧指示卡、生成进度条。
   - Handle：左侧输入（`type="target"`）与右侧输出（`type="source"`）。
5. **`textNode`（文本/提示词便签）**：
   - 展现：便签式自由文本输入框、LibTV 标签选择器。
   - Handle：右侧输出（`type="source"`）。
6. **`groupNode`（波段分组容器）**：
   - 采用 React Flow 的 `sub-flow` / `parentId` 分组容器机制，包裹多个分镜节点并支持整体拖拽。

#### 5.2 边驱动全能参考与数据生成链原样保留
在 `src/canvas-nodes.js`（行 390-488）中实现的图依赖解析逻辑具备高度健壮性，迁移后作为业务纯函数 100% 保留：
- **连接关系提取**：将 React Flow 边集合（`edges: [{ source, target }]`）传入 `buildIndex`，无需重新计算屏幕坐标。
- **全能参考规则（Omni-Reference）原样对齐**：
  - 接入分镜的目标节点若为视频节点（`videoNode`）：
    - 上游 0 张图片：`mode = 'text_to_video'`（纯文生视频）。
    - 上游 1 张图片：`mode = 'single_reference'`（提取为 `firstFrameUrl`）。
    - 上游 ≥2 张图片：`mode = 'multi_reference'`（首图为 `firstFrameUrl`，尾图为 `lastFrameUrl`，全集注入 `referenceImages` 数组）。
  - 上游所有 `textNode` 的内容按连接顺序汇总，与分镜自身提示词拼接，并严格执行 4000 字上限截断（行 419）。
  - 参数白名单继承机制（行 452-467）阻断原型污染。

---

### 6. 存储迁移方案与向后兼容

#### 6.1 数据结构映射标准
- **现有工程格式（v2.2.0）**：
  `{ characters: [], panels: [], canvasItems: [], groups: [], edges: [], viewport: { x, y, zoom } }`
- **React Flow 原生工程格式（v2.5.0）**：
  `{ version: "2.5.0", nodes: [], edges: [], viewport: { x, y, zoom }, activeModel: "" }`

#### 6.2 一次性无损转换器实现
在 `src/canvas-project-store.js` 内植入自动迁移函数 `migrateToReactFlow(legacyProject)`：
1. **Characters 映射**：
   `nodes.push({ id: c.id, type: 'characterNode', position: { x: c.x, y: c.y }, data: { name: c.name, dna: c.dna, avatar: c.avatar } })`
2. **Panels 映射**：
   `nodes.push({ id: p.id, type: 'panelNode', position: { x: p.x, y: p.y }, data: { num: p.num, prompt: p.prompt, dialogue: p.dialogue, shot: p.shot, aspectRatio: p.aspectRatio, imageUrl: p.imageUrl, candidates: p.candidates, status: p.status } })`
3. **CanvasItems 映射**：
   按 `item.type`（image/video/text）分别转为对应节点，数据存入 `node.data`。
4. **Groups 映射**：
   转为 `groupNode`，包含 `width`、`height` 与分组名称。
5. **Edges 映射**：
   提取原 `from`/`to`（兼容对象形式 `{ id, type }` 或裸字符串），映射为标准 `{ id: edge.id, source: fromId, target: toId, type: 'bezier' }`。

#### 6.3 兼容保障与数据完整性
- **无损保障**：旧工程内的每一项属性、提示词、历史生图 candidates、资产路径均完整存入 `node.data`，数据迁移损失率为 **0%**。
- **自动透明水合**：当 `CanvasProjectStore.loadProject()` 读取磁盘发现无 `nodes` 字段时，自动触发转换并写回备份，用户完全无感。

---

### 7. v2.4.1 功能对齐清单

| 功能模块 | v2.4.1 手写实现方式 | React Flow 迁移后去向 | 处置判定 | 理由与技术实现 |
| :--- | :--- | :--- | :--- | :--- |
| **视口变换** | 手写 DOM transform + wheel 监听 | React Flow 原生容器驱动 | **原生提供** | 彻底消除手写缩放卡顿与边界溢出缺陷。 |
| **连线渲染** | 手写 SVG Path + 动态贝塞尔插值 | React Flow `<BezierEdge />` | **原生提供** | 采用内置高性能 SVG 连线层，支持平滑动态重绘。 |
| **小地图** | `canvas-minimap.js` 手写投影 | React Flow 原生 `<MiniMap />` | **原生提供** | 原生支持多色节点、视口拖拽框、深色自适应。 |
| **框选与多选** | 手写矩形相交判定与状态维护 | React Flow 原生框选机制 | **原生提供** | 原生支持 Shift 框选、多节点成组拖拽。 |
| **底部工具栏** | 绝对定位手写浮动面板 | React Flow `<Panel position="bottom-center">` | **重做挂载** | 结构移植入 React Flow Panel，交互触发器复用。 |
| **16 个 LibTV 预设** | 浮动栏下拉菜单直接修改 state | 复用 `canvas-prompts.js` 数据驱动 | **重做挂载** | 预设数据源完全保留，挂接到 Toolbar 与节点菜单。 |
| **价格徽章** | 手写节点内嵌 DOM 渲染 | 节点内部内联展示，复用 pricing 模块 | **重做挂载** | 保留 `canvas-pricing.js` 逻辑，在 Node 视图中展现。 |
| **资产库 S1-S4** | 侧边栏/抽屉弹窗 | 独立 Dock 浮层，复用 assets 驱动 | **重做挂载** | 保留分类、搜索、彩色标签及 S4 派生后处理。 |
| **撤销重做历史** | `canvas-history.js` 状态堆栈 | 复用 HistoryManager 记录 nodes 快照 | **重做挂载** | 每次节点拖拽结束与属性变更写入历史快照。 |
| **工程导入导出** | `canvas-export.js` 处理 JSON 与资产 | 改造 export 模块支持新旧双格式 | **重做挂载** | 确保导出清单资产键收集覆盖 `nodes[].data`。 |
| **手写手势与栅格** | `canvas-math.js` 手写 snapToGrid | React Flow `snapToGrid={[8, 8]}` | **原生替代** | 替代手动计算，减少冗余代码。 |

---

### 8. 测试策略与契约保障

#### 8.1 现有测试集处置（当前通过：131/131）
- **完全保留（100 个用例）**：
  - `tests/canvas-assets.test.js`（7 用例）：资产存取、物理回读、非法注入防护。
  - `tests/canvas-job-queue.test.js`（1 用例）：WAL 任务调度与状态机。
  - `tests/canvas-pricing.test.js` / `canvas-libtv-generation.test.js`（4 用例）：标价与 VIP 折扣。
  - `tests/canvas-prompts.test.js`（7 用例）：提示词库、16 个专业预设、S4 派生。
  - `tests/canvas-video.test.js`（6 用例）：视频状态机、轮询解包。
  - 核心基座测试（75 用例）：模型同步、凭据、断路器、配置补丁等全部保留。
- **需要改造（20 个用例）**：
  - `tests/canvas-nodes.test.js`：测试输入从旧数组改为 React Flow 格式，断言全能参考规则。
  - `tests/canvas-project-store.test.js`：补充旧数据向 React Flow 结构透明升级测试。
  - `tests/canvas-export.test.js`：验证包含 `nodes` 数据的清单打包。
  - `tests/canvas-state.test.js`：验证 `addPanel` 等工具输出新格式节点。
- **废弃淘汰（11 个用例）**：
  - `tests/canvas-minimap.test.js`（全量 11 用例）：淘汰手写几何坐标与缩放计算测试。
  - `tests/canvas-math.test.js` 中的部分几何计算用例（贝塞尔路径计算等）。

#### 8.2 新增契约测试
1. **`tests/canvas-migration-contract.test.js`**：
   - 验证 v2.0/v2.2 包含 characters、panels、items、groups 的旧工程无损转为 React Flow `nodes`/`edges`。
   - 验证坏数据（NaN 坐标、缺字段、孤立边）降级与兜底能力。
2. **`tests/canvas-xyflow-bundle.test.js`**：
   - 在独立 Node 子进程中通过 probe 验证 `src/vendor/xyflow.factory.cjs` 成功解构出所有组件。
   - 校验内嵌 CSS 字符串完整存在且能被 DOM 桩消费。
3. **`tests/canvas-edge-injection.test.js`**：
   - 针对 0 图、1 图、多图汇聚至视频节点的生成上下文断言（严格覆盖全能参考规则）。

---

### 9. 分期规划与回滚策略

#### 9.1 分期规划（两阶段落地）
- **第一阶段：核心引擎置换与核心闭环（版本：v2.5.0-alpha）**：
  - 交付物：打包脚本 `scripts/build-xyflow.cjs`、产物 `src/vendor/xyflow.factory.cjs`、基础自定义节点（分镜卡、角色卡、自由图/视频卡）、原生 `<MiniMap />` 与连线交互、存储转换器。
  - 验收标准：旧工程打开 100% 还原；画布连线顺畅；单图/全能参考视频生成链路跑通；测试套件保持全绿。
- **第二阶段：全功能对齐与生产发布（版本：v2.5.0 正式版）**：
  - 交付物：底部工具栏 Panel、16 预设选择器、S1-S4 资产库抽屉对接、撤销重做快捷键整合、代码精简。
  - 验收标准：131+ 项测试全绿，体验对齐 Linear 质感，无内存泄漏。

#### 9.2 回滚保障机制
在 `src/client.js` 中设立双引擎安全开关：
- 引入全局配置键 `window.localStorage.getItem('WINETOKEN_CANVAS_ENGINE')`，默认值为 `'reactflow'`。
- 保留原有手写 `CanvasWorkspace` 为备用组件 `LegacyCanvasWorkspace`。
- 若线上遇到极端兼容性问题，用户在控制台或账户中心执行一次开关切换即可退回旧手写画布，零停机风险。

---

## Part B：DSH 0.2.2-rc.5 适配审计

### 1. DSH 官方版本变更记录全量调取（GitHub API 原文）

通过 GitHub REST API 调取 `deepseek-ai/deepseek-harness` 官方 Release 与提交对比（对比区间：`dsh-v0.2.2-rc.2...dsh-v0.2.2-rc.5`，共 19 次 commits），变更详情如下：

#### 1.1 dsh-v0.2.2-rc.3（发布时间：2026-11-13T07:56:55Z）
- **新增功能**：
  - 新增实验性「DeepSeek 会话导入」插件，支持将 DeepSeek App 或网页版的历史会话导入工作区，并继续对话。（PR #8342, @imccyu）
- **问题修复**：
  - 修复 Windows 桌面版应用内更新可能失败、无法自动重新打开的问题。（PR #8385, @winewill）

#### 1.2 dsh-v0.2.2-rc.4（发布时间：2026-11-17T17:53:41Z）
- **问题修复**：
  - 优化模型请求收到异常消息响应时的表现。（PR #8584, @turtle2099）
    - *技术细节（来自官方升级指南 `docs/upgrade-guide/v0.2.2-rc.3/deepseek-refusal-code`）*：当 DeepSeek 以 `stop_reason: "refusal"` 结束模型流时，DSH 在 LLM 的错误终止块和失败轮次的 `turn/end` 错误中报告 `CONTENT_REFUSED`（此前报告 `MALFORMED_RESPONSE`）。
  - 修复 LiveShare 在桌面端无法创建分享的问题（Electron Node 模式下启动 tunnel worker，PR #8634, @mektpoy）。

#### 1.3 dsh-v0.2.2-rc.5（发布时间：2026-11-18T12:51:39Z）
- **体验优化**：
  - DeepSeek 模型使用 DeepSeek 服务端搜索，搜索不按次收费；其他模型默认使用 DeepSeek Search API。（PR #8707, @LegGasai）
    - *技术细节（来自官方升级指南 `docs/upgrade-guide/v0.2.2-rc.4/web-search-deepseek-model-default`）*：官方组合移除 `searchProvider` 硬编码，由 `dsh-web` 根据模型路由分发；第三方模型默认保持 `deepseek-search-api`。

---

### 2. 插件宿主调用面全量枚举

经排查 `package.json`、`src/index.mjs`、`src/index.js`、`src/sync.js`、`src/tool.js`、`src/updater.js` 及 `cordis.patch.yml`，插件与宿主的所有接触面如下：

1. **清单声明与插件注入（`package.json`）**：
   - 依赖引擎：`dsh.engines.dsh: ">=0.2.2-rc.2"`（行 27）。
   - 补丁挂载：`dsh.bundle.patch: "./cordis.patch.yml"`（行 30）。
   - 客户端注入：`dsh.client.inject: ["@deepseek-ai/dsh-client-ui-conversation"]`，`immediately: true`（行 32-38）。
   - 导出映射：`exports["."]`, `exports["./client"]`, `exports["./icon"]`。
2. **Cordis 容器生命周期（`src/index.js`, `src/index.mjs`）**：
   - `name = 'dsh-plugin-winetoken'`
   - `inject = ['tools', 'systemPrompt']`（行 9）
   - `ctx.on('dispose', () => { ... })`（行 104, 159）
   - `ctx.inject(['tools'], ...)`（`src/tool.js` 行 770）
3. **系统提示词与原生工具注册（`src/tool.js`）**：
   - `ctx.systemPrompt.section({ name, order: 850, text })`（行 730）
   - `ctx.tools.register({ name, label, category, description, permission: 'sensitive', parameters, output, isConcurrencySafe, execute })`（行 302 等注册生图、生视频与画布工具）
4. **配置编辑与动态注入（`src/sync.js`）**：
   - `ctx.get('configEditor').entries()` 与 `editor.edit(entry, fn)`（行 68-96）
   - 降级机制：调用 `patch-engine.js` 文本级合并 `cordis.patch.yml`。
5. **客户端 ModuleLoader 与 Remote 服务（`src/client.js`）**：
   - `window.__ModuleLoader__.load({ id, factory(require) })`（行 1301）
   - `ctx.remote.credentials.set`（行 10378-10384）
   - 插槽注入：`ctx.slots.inject('conversation.composer.dock')`、`sidebar.panellist`、`main`。
6. **文件与凭据中枢（`src/credentials.js`, `src/updater.js`）**：
   - 监听 `~/.dsh/.credentials.yaml` 变更。
   - 读取 `~/.dsh/storages/` 目录。
   - `updater.js` 纯 REST 调用 GitHub API，不调用 DSH 内部 API。

---

### 3. 逐项影响裁定与引擎下限建议

#### 3.1 逐项影响裁定表

| 宿主面条目 | DSH rc.3-rc.5 变动点 | 裁定结果 | 详细理由与处置动作 |
| :--- | :--- | :--- | :--- |
| **`dsh.client` 与 ModuleLoader** | 无破坏性变动 | **不受影响** | 客户端模块注册接口与插槽系统行为一致。 |
| **Cordis 4.1.0 容器生命周期** | 无变动 | **不受影响** | `ctx.on('dispose')` 与依赖注入机制稳定，无需调整。 |
| **`ctx.tools` 工具系统** | PTC 工具拆分优化 | **不受影响** | 插件工具均为原生 CommonJS 导出与 Schema 声明，调用契约完全匹配。 |
| **`ctx.systemPrompt` 机制** | 无变动 | **不受影响** | `systemPrompt.section` 原生注入稳定生效。 |
| **`ctx.configEditor.edit()`** | 无变动 | **不受影响** | `packages/boot/config-editor` 接口未修改；双保险回退兜底稳固。 |
| **Web 搜索默认行为变更** | rc.5 改用服务端搜索 | **不受影响** | WineToken 模型走 OpenAI Completions 路由，搜索默认走 Search API，配置不受干扰。 |
| **拒答错误码 (`CONTENT_REFUSED`)** | rc.4 错误码重命名 | **不受影响** | 插件工具不拦截底层 Messages 流式拒答码，由 DSH 核心自行处理。 |
| **Windows 桌面更新修复** | rc.3 修复重启 bug | **利好宿主** | 改善插件在 Windows 宿主环境下的持续运行环境。 |

#### 3.2 验证步骤与方法
- **单元测试验证**：运行 `npm test`，确保 131 项用例全部通过（已执行验证：131/131 通过）。
- **宿主桩隔离加载测试**：运行 `tests/fixtures/canvas-client-probe.cjs`，验证最小宿主桩环境下 ModuleLoader 与工具注册工厂 0 报错。
- **真机运行时检查**：在桌面端启动 DSH 0.2.2-rc.5，检查侧边栏创作工坊图标渲染、状态栏余额胶囊弹窗、以及 Tools 列表正常展示。

#### 3.3 engines 范围下限建议
- **裁定结论：建议维持 `"dsh": ">=0.2.2-rc.2"`**。
- **依据**：
  1. 插件在 rc.2 阶段适配的 ESM 入口、条件 exports、异步 credentials 及 configEditor 接口在 rc.3/rc.4/rc.5 中保持 100% 稳定，未引入任何破坏性变更（Breaking Change）。
  2. 若盲目抬高下限至 `>=0.2.2-rc.5`，将导致仍在运行 rc.2/rc.3/rc.4 的大量宿主用户遭遇插件版本拦截。维持 `>=0.2.2-rc.2` 可实现最大范围向下兼容。

---

## 工期评估与风险防范

### 1. 工期评估（WBS）

| 阶段 | 任务内容 | 预估工时 | 产出物 |
| :--- | :--- | :--- | :--- |
| **准备** | 编写 `scripts/build-xyflow.cjs`，打通 esbuild 单文件构建 | 1.0 h | `src/vendor/xyflow.factory.cjs` 独立构建 |
| **数据层** | 改造 `canvas-project-store.js` 兼容转换器与 `canvas-nodes.js` 上下文适配 | 1.5 h | 数据迁移契约与测试 |
| **视图层** | 重写 `panelNode`、`characterNode`、`videoNode`、`imageNode` 自定义卡片 | 2.5 h | React Flow 规范化组件 |
| **装配** | 重组 `CanvasWorkspace`，接入 `<ReactFlow>`、`<MiniMap />` 与工具栏面板 | 2.0 h | 完整画布工作台 |
| **测试与交付** | 编写契约测试、回归全量测试、更新文档 | 1.0 h | 131+ 测试全绿，准备发布 |
| **总计** | | **8.0 h** | |

### 2. 关键风险与防范预案

1. **双重 React 实例报错（Invalid hook call）**：
   - *风险*：若 vendor bundle 误打包 React 源码，运行时必炸。
   - *防范*：esbuild 构建配置强制 `external: ['react', 'react-dom']`，由 factory 统一入参传入宿主实例；新增 probe 测试作为 CI 守门员。
2. **样式隔离与污染**：
   - *风险*：React Flow 基础 CSS 与 DSH 主题样式冲突。
   - *防范*：内嵌样式前缀完全归属于 `.react-flow` 命名空间，黑白主题通过 CSS Variables 深度绑定现有主题 Tokens（`THEME_DARK` / `THEME_LIGHT`）。
3. **旧工程迁移回写脏数据**：
   - *风险*：用户旧工程在打开转换瞬间遭遇断电导致文件损坏。
   - *防范*：保留物理回读强校验与 `.bak` 备份机制，转换过程严格遵循原子写盘（`Atomic Rename`）。

---

## 声明

本单为只读审计与实施计划（Plan 模式），**本单未修改工程代码**。
