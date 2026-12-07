# 漫剧画布 UI 缺陷根因定位与修复方案（v2.4.1）

本文档针对漫剧画布在 DSH 真机验收中出现的两个严重 UI 缺陷提供完整的源码级定位、几何破裂机理分析、修复方案与测试回归规范。本文档已吸收用户批准的两条修正。

---

## 批准修正记录（2026-11-19）

1. **修正 1（缺陷 1 中屏策略）**：
   - 900–1280px 中屏档：底部工具栏不要继续居中，改为左对齐（`left: 16px`、去掉 `transform: translateX(-50%)`），从几何空间上直接保证与右下角视口浮岛零重叠；
   - 窄屏（<900px）：保持居中（`left: 50%; transform: translateX(-50%)`）+ `bottom: 64px` 上移错层；
   - 大屏（≥1280px）：维持现状不变（`left: 50%; transform: translateX(-50%); bottom: 16px`）。
2. **修正 2（缺陷 2 常规锚点保持）**：
   - `calculateSmartConnectionPath` 在“目标卡位于源卡右侧”这一常规情形下，锚点必须与现状严格一致：
     - 起点：角色卡右缘现有锚点高度（$startX = 260$，$startY = 60 + \text{safeCharIndex} \times 246 + 65$）；
     - 终点：分镜卡左缘 `(p.x, p.y + 30)`；
     - 控制点与切线保持现有水平延伸口径；
   - 仅当目标卡进入上、下、左象限时，才动态切换到对应边的智能贴合锚点。
   - 目的：绝不改变 v2.4.0 已验收的常规连线视觉，只修复跨象限时的断裂与穿模。

---

## 一、缺陷 1：小窗口下底部工具栏文字挤压与右侧栏目遮挡

### 1.1 DOM 结构与定位方式分析

两个发生重叠与挤压的栏目均挂载于视口容器 `#winetoken-canvas-viewport` 下（`src/client.js` 第 5254 行，具有 `position: relative; overflow: hidden; width: 100%; height: 100%`），属于同一层级的绝对定位浮层（包含块为画布视口）。

#### 1. 画布底部中央悬浮工具栏（`#winetoken-canvas-bottom-toolbar`）
- 源码位置：`src/client.js` 第 6006-6079 行。
- 定位方式（大屏现状）：
  ```javascript
  position: 'absolute',
  bottom: '16px',
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 100
  ```
- 宽度来源与内容构成：
  - 容器采用 `display: flex; align-items: center; gap: 6px; padding: 6px 14px`。
  - 未设定 `width`、`max-width` 或 `flex-shrink` 边界约束。
  - 内部包含 5 个生成节点按钮（图片、视频、文本、分镜、角色，每项宽约 55px）、1 个分割线（5px）、2 个库入口按钮（预设库、资产库，每项宽约 66px）、1 个分割线（5px）以及 1 个标签筛选下拉框（`select`，宽约 95px）。
  - 按钮样式（第 6029 行）为 `display: flex; align-items: center; gap: 4px; padding: 4px 8px`，内部未设置 `white-space: nowrap`，子项无 `flex-shrink: 0`。
  - 常态自然展开总宽度约为 580px 至 600px。

#### 2. 画布右下角视口浮岛（缩放比与帮助入口）
- 源码位置：`src/client.js` 第 5894-6003 行。
- 定位方式：
  ```javascript
  position: 'absolute',
  bottom: '16px',
  right: '20px',
  zIndex: 100
  ```
- 宽度来源与内容构成：
  - 容器采用 `display: flex; align-items: center; gap: 6px; padding: 5px 10px`。
  - 内部包含视口缩放控制组（`-`、缩放百分比、`+`、`适应`，宽约 150px）、功能开关组（`小地图`、`提示词`，宽约 95px）、分割线（9px）以及辅助动作组（`快捷键`、`AI拆镜`、`教程`，宽约 190px）。
  - 常态自然展开总宽度约为 430px 至 450px。

---

### 1.2 破裂机制逐项剖析

#### 机制 1：几何遮挡与空间争夺（物理碰撞）
- 底部工具栏是以视口中轴线为基准向两侧对称延伸，其右边缘横坐标为：
  $$X_{toolbar\_right} = 0.5 \times W_{viewport} + 290\text{px}$$
- 右下角栏目是以视口右边缘为基准向左延伸，其左边缘横坐标为：
  $$X_{island\_left} = W_{viewport} - 20\text{px} - 440\text{px} = W_{viewport} - 460\text{px}$$
- 两者发生物理相交重叠的临界条件为：
  $$X_{toolbar\_right} > X_{island\_left} \iff W_{viewport} < 1500\text{px}$$
- 在常规 1080p 屏幕开启侧边栏、笔记本屏幕（1366×768 或 1440×900）以及分屏工作模式下，视口宽度普遍在 800px 至 1300px 之间，必然产生 100px 至 350px 的严重空间重叠。底部工具栏直接覆盖在右下角栏目上方，导致缩放控件与功能按钮被遮挡无法点击。

#### 机制 2：CJK 字符自动断行与竖排塌陷（文字挤压）
- 在 CSS 规范中，中日韩（CJK）文字各字符之间默认均为合法断行点。
- 工具栏各按钮内的 `span` 文本与按钮容器均未声明 `white-space: nowrap`，且子项无 `flex-shrink: 0`。
- 当视口极窄导致弹性盒受到外部尺寸约束挤压时，浏览器弹性布局算法优先将无约束文本压缩至最小内容宽度（min-content width）。此时一个汉字即占满一行，“图片”被迫在“图”与“片”之间换行，字形上下堆叠成竖排，按钮高度被强行撑高，边框畸变，整体布局破裂。

#### 机制 3：居中偏移穿透左边界（左侧顶死与溢出）
- 工具栏居中依靠 `left: 50%; transform: translateX(-50%)` 定位。
- 其左边缘横坐标为 $X_{toolbar\_left} = 0.5 \times W_{viewport} - 290\text{px}$。
- 当视口宽度 $W_{viewport} < 580\text{px}$ 时，左边缘坐标为负值，导致左侧“图片”、“视频”按钮直接被裁切到屏幕外，用户无法点击。

---

### 1.3 修复方案与响应式断点策略（吸收修正 1）

#### 1. 防挤压保底规范（强制规则）
- 针对 `#winetoken-canvas-bottom-toolbar` 内部所有按钮及 `select`，强制注入：
  - `whiteSpace: 'nowrap'`
  - `flexShrink: 0`
- 针对右下角浮岛内所有按钮补充 `whiteSpace: 'nowrap'` 与 `flexShrink: 0`。
- 底部工具栏容器增加 `maxWidth: 'calc(100% - 32px)'`、`overflowX: 'auto'`、`scrollbarWidth: 'none'`。

#### 2. 响应式断点划分与行为矩阵（吸收修正 1）

| 视口宽度 $W$ | 布局形态 | 底部中央工具栏定位与样式 | 右下角视口浮岛表现 | 视觉冲突解决机制 |
| :--- | :--- | :--- | :--- | :--- |
| **$W \ge 1280\text{px}$（大屏常态）** | 完全维持现状 | `bottom: 16px; left: 50%; transform: translateX(-50%)`，完整图文展开，宽约 580px | `bottom: 16px; right: 20px`，完整图文展开，宽约 430px | 间隙充足（无重叠），大屏视觉零变动 |
| **$900\text{px} \le W < 1280\text{px}$（中等窗口）** | **工具栏左对齐（修正 1）** | **`bottom: 16px; left: 16px; transform: none`（左对齐）**；间距收紧（`gap: 4px; padding: 4px 10px`），保持图文展开（占位约 16px ~ 530px） | 保持 `bottom: 16px; right: 20px`；「快捷键/AI拆镜/教程」转为纯图标（占位约 $W-240\text{px} \sim W-20\text{px}$） | **几何隔离**：工具栏在最左侧（$< 530\text{px}$），浮岛在最右侧（$> 660\text{px}$），彻底零重叠 |
| **$W < 900\text{px}$（窄屏小窗口）** | **垂直错层 + 居中** | **工具栏上移错层**：改为 `bottom: 64px; left: 50%; transform: translateX(-50%)`；极窄下按钮转为纯图标（宽降至 290px） | 保持在底部 `bottom: 16px; right: 16px`，纯图标紧凑模式 | **垂直分层**：错开垂直高度（Z轴错层），水平不再冲突 |

---

## 二、缺陷 2：节点上移后连线消失与断裂

### 2.1 连线渲染实现审计

#### 1. 连线层结构与 SVG 尺寸
- 源码位置：`src/client.js` 第 6542-6575 行（拓扑流光连线层）。
- 容器实现：
  ```javascript
  h('svg', {
    style: {
      position: 'absolute',
      left: 0,
      top: 0,
      width: '5000px',
      height: '5000px',
      pointerEvents: 'none'
    }
  }, panels.map(p => { ... }))
  ```
- 定位与包含块：挂载于 `canvasLayerRef` 变换视口层内部，以世界坐标系原点 `(0, 0)` 为基准定位。
- **溢出与裁剪属性**：该 `<svg>` 标签**未设置 `overflow: visible`**。依据浏览器默认样式表（`svg:not(:root) { overflow: hidden; }`），该 SVG 视口执行四向裁切。
- 结构缺陷伴随项（第 6577 行）：通用连线（`edges.map`）和临时连线（`connectDrag`）中的 `<path>` 元素被直接渲染在 `div` 下，脱离了 `<svg>` 命名空间。

#### 2. 路径坐标计算逻辑
- 源码位置：`src/client.js` 第 6556-6568 行。
- 坐标计算：
  - 起点（角色卡锚点）：$startX = 260$，$startY = 60 + \text{safeCharIndex} \times 246 + 65$（主角首卡为 125）；
  - 终点（分镜卡）：$endX = p.x$，$endY = p.y + 30$；
  - 控制点：$ctrlX1 = ctrlX2 = startX + (endX - startX) \times 0.5$；$ctrlY1 = startY$；$ctrlY2 = endY$；
  - 路径指令：`M startX startY C ctrlX1 ctrlY1, ctrlX2 ctrlY2, endX endY`。

#### 3. 拖拽与重绘触发链路
- 触发源：`src/client.js` 第 3978-4012 行 `beginObjectDrag` 内的 `handleDragMove`。
- 拖拽过程：每次鼠标移动触发 `pointermove`，计算世界坐标增量后调用 `setPanels(...)`，触发 React 状态重算与组件重新渲染，驱动 `panels.map` 实时更新贝塞尔路径 `d`。
- 拖拽结束：触发 `handleDragUp`，清空对齐参考线，最终坐标保留在 `panels` 状态中。

---

### 2.2 根因定位与机理排查

#### 根因 1（第一主因）：SVG 视口未声明 `overflow: visible`，负 Y 轴坐标被物理裁剪
- 代码出处：`src/client.js` 第 6542-6550 行。
- 机理推导：
  1. 主角卡片位于顶部左侧（`top: 60px`，锚点 $startY = 125\text{px}$）；
  2. 分镜卡高度为 420px（16:9 卡片高 240px）；
  3. 当用户把分镜卡 #1 向上拖拽到角色卡上方时，分镜卡的顶部 $p.y$ 必然小于 60px。若完整移到角色卡上方，则 $p.y \le 60 - 420 = -360\text{px}$，终点 $endY = p.y + 30$ 变为负值（例如 $-330\text{px}$）；
  4. 贝塞尔路径从起点 $(260, 125)$ 向上穿过 $Y = 0$ 轴前往负坐标区域；
  5. **但 SVG 视口原点定死在 `top: 0` 且默认应用 `overflow: hidden`**，浏览器图形管线直接将所有 $Y < 0$ 的像素全部裁切；
  6. 屏幕上仅保留从起点 $(260, 125)$ 延伸至视口边界 $Y = 0$ 的短短一小截虚线（约 125px 高度），其余主体全部进入负空间不可见。
  - **此机理与用户原话“把卡片搬到上面去，只剩角色卡右侧一小截虚线桩，主体曲线不见了”完全吻合。**

#### 根因 2（第二主因）：控制点切线水平硬绑定，跨象限/上方时发生反向穿模与死折
- 代码出处：`src/client.js` 第 6556-6568 行。
- 机理推导：
  1. 现有算法强行假定分镜卡永远在角色卡右侧，控制点切线被锁定在水平方向（$ctrlY1 = startY, ctrlY2 = endY$）；
  2. 当分镜卡移动到角色卡上方且 $p.x \le 260$ 时，$(endX - startX) * 0.5$ 变为负数，$ctrlX1 < startX$；
  3. 连线从角色卡右侧锚点（$X=260$）引出后，立即调头向左折返，从卡片内部穿模穿出；
  4. 且终点硬绑定在分镜卡左边缘，当分镜卡处于上方时，连线未能贴合分镜卡底边，导致几何形态扭曲。

---

### 2.3 修复方案与纯函数重构（吸收修正 2）

#### 1. 修复 SVG 视口限制与 DOM 命名空间对齐
在 `src/client.js` 第 6542 行的 `<svg>` 上注入 `overflow: 'visible'`，并将原先脱离 SVG 的 `edges.map` 和 `connectDrag` 统一纳回 `<svg>` 内部：
```javascript
h('svg', {
  style: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible', // 核心：彻底消除负坐标与大范围裁切
    pointerEvents: 'none'
  }
}, [
  ...panels.map(p => { ... }),
  ...edges.map(e => { ... }),
  connectDrag ? ... : null
])
```

#### 2. 在 `src/canvas-math.js` 沉淀智能贝塞尔连线纯函数（吸收修正 2）
在 `src/canvas-math.js` 中新增纯函数 `calculateSmartConnectionPath(sourceBox, targetBox, options = {})`：

```javascript
/**
 * 智能节点间拓扑连线计算（吸收修正 2：常规右侧保持原有锚点视觉，仅跨象限自适应）
 * @param {{x: number, y: number, width: number, height: number}} sourceBox
 * @param {{x: number, y: number, width: number, height: number}} targetBox
 * @param {{defaultStartY?: number, defaultEndY?: number}} [options]
 * @returns {string} SVG 贝塞尔曲线指令路径
 */
function calculateSmartConnectionPath(sourceBox, targetBox, options = {}) {
  const sxRight = sourceBox.x + sourceBox.width;
  const txLeft = targetBox.x;

  // 常规情形（目标在源节点右侧）：严格保持 v2.4.0 现有口径与视觉
  if (txLeft >= sxRight - 20) {
    const startX = sxRight;
    const startY = typeof options.defaultStartY === 'number'
      ? options.defaultStartY
      : sourceBox.y + sourceBox.height / 2;
    const endX = targetBox.x;
    const endY = typeof options.defaultEndY === 'number'
      ? options.defaultEndY
      : targetBox.y + 30;
    const dx = endX - startX;
    const ctrlX1 = startX + dx * 0.5;
    const ctrlY1 = startY;
    const ctrlX2 = startX + dx * 0.5;
    const ctrlY2 = endY;
    return `M ${startX} ${startY} C ${ctrlX1} ${ctrlY1}, ${ctrlX2} ${ctrlY2}, ${endX} ${endY}`;
  }

  // 跨象限情形：目标卡移动到上方、下方或左侧
  const scx = sourceBox.x + sourceBox.width / 2;
  const scy = sourceBox.y + sourceBox.height / 2;
  const tcx = targetBox.x + targetBox.width / 2;
  const tcy = targetBox.y + targetBox.height / 2;
  const dx = tcx - scx;
  const dy = tcy - scy;

  let sourceAnchor, targetAnchor, cp1, cp2;

  // 垂直主导关系（上方或下方）
  if (Math.abs(dy) > Math.abs(dx)) {
    if (dy < 0) {
      // 目标在上方：源节点顶边 -> 目标节点底边
      sourceAnchor = { x: scx, y: sourceBox.y };
      targetAnchor = { x: tcx, y: targetBox.y + targetBox.height };
      const dist = Math.max(Math.abs(dy) * 0.5, 40);
      cp1 = { x: sourceAnchor.x, y: sourceAnchor.y - dist };
      cp2 = { x: targetAnchor.x, y: targetAnchor.y + dist };
    } else {
      // 目标在下方：源节点底边 -> 目标节点顶边
      sourceAnchor = { x: scx, y: sourceBox.y + sourceBox.height };
      targetAnchor = { x: tcx, y: targetBox.y };
      const dist = Math.max(Math.abs(dy) * 0.5, 40);
      cp1 = { x: sourceAnchor.x, y: sourceAnchor.y + dist };
      cp2 = { x: targetAnchor.x, y: targetAnchor.y - dist };
    }
  } else {
    // 水平反向（目标在左方）
    sourceAnchor = { x: sourceBox.x, y: scy };
    targetAnchor = { x: targetBox.x + targetBox.width, y: tcy };
    const dist = Math.max(Math.abs(dx) * 0.5, 40);
    cp1 = { x: sourceAnchor.x - dist, y: sourceAnchor.y };
    cp2 = { x: targetAnchor.x + dist, y: targetAnchor.y };
  }

  return `M ${sourceAnchor.x} ${sourceAnchor.y} C ${cp1.x} ${cp1.y}, ${cp2.x} ${cp2.y}, ${targetAnchor.x} ${targetAnchor.y}`;
}
```

在 `src/client.js` 第 6551 行中，角色卡包围盒为 `{ x: 40, y: 60 + safeCharIndex * 246, width: 220, height: 230 }`，分镜卡为 `{ x: p.x, y: p.y, width: p.width || 280, height: p.height || 420 }`，`options.defaultStartY = 60 + safeCharIndex * 246 + 65`，`options.defaultEndY = p.y + 30`。
- 当分镜在右方时，输出与 v2.4.0 原样完全一致；
- 当分镜移到上方时，自适应切换为从角色卡顶缘向上连入分镜卡底缘，彻底杜绝穿模与折断。

---

### 2.4 建议的纯函数级回归测试用例

在 `tests/canvas-math.test.js` 中新增测试用例集：
1. **测试用例 1（常规右侧保持原有口径验证，修正 2）**：
   - 输入：`source = { x: 40, y: 60, width: 220, height: 230 }`，`target = { x: 360, y: 60, width: 280, height: 420 }`，`options = { defaultStartY: 125, defaultEndY: 90 }`。
   - 断言：返回值必须严格匹配 `M 260 125 C 310 125, 310 90, 360 90`，与现有常规视觉 100% 一致。
2. **测试用例 2（上移跨象限场景）**：
   - 输入：`source = { x: 40, y: 60, width: 220, height: 230 }`，`target = { x: 40, y: -400, width: 280, height: 420 }`。
   - 断言：返回路径起点 Y 必须为源节点顶边（60），终点 Y 必须为目标节点底边（20），控制点沿垂直法向向上延伸，无 `NaN`，支持负坐标。
3. **测试用例 3（左移反向水平场景）**：
   - 输入：`source = { x: 300, y: 100, width: 200, height: 200 }`，`target = { x: 50, y: 100, width: 100, height: 100 }`。
   - 断言：起点为源节点左边（X=300），终点为目标节点右边（X=150），无内模穿折。

---

## 三、风险与回归影响面

1. **样式与视觉回归风险**：
   - SVG 容器设置 `overflow: visible` 不会导致页面滚动条异常，外层 `#winetoken-canvas-viewport` 具有严格的 `overflow: hidden`，画布外内容依然会被视口边界正确约束；
   - 大屏窗口（$W \ge 1280\text{px}$）下底部工具栏居中与右下角浮岛展开保持现状，体验零变动；
   - 常规右侧连线视觉按修正 2 严格保持原样，回归风险降为零。
2. **渲染与交互性能**：
   - 响应式断点仅在窗口尺寸变动时触发一次状态更新，不影响画布漫游平移和卡片拖拽的高频 60FPS 帧率；
   - 智能象限连线为纯算术运算，耗时 $< 0.1\text{ms}$，零卡顿开销。
3. **工程数据持久化**：
   - 纯展现层与数学函数改动，不改变 `panels`、`characters` 或 `edges` 的存储结构（Schema），完全兼容历史备份。

---

## 四、预计改动文件清单与执行顺序

### 预计改动文件清单
1. `src/canvas-math.js`：实现并导出 `calculateSmartConnectionPath` 智能象限连线纯函数（吸收修正 2）；
2. `tests/canvas-math.test.js`：追加覆盖常规保持、节点上移、反向左移的单元测试；
3. `src/client.js`：
   - 连线层 SVG 增加 `overflow: visible`，收归非标准 `<path>` 节点，接入智能连线计算；
   - 工具栏与视口浮岛按钮注入 `whiteSpace: 'nowrap'`、`flexShrink: 0`；
   - 增加视口宽度监听，实现大屏保持、中屏左对齐（修正 1）、小屏错层的三级自适应。

### 推荐执行顺序
1. **第一步（算法与单测先行）**：在 `src/canvas-math.js` 中实现智能连线算法，并在 `tests/canvas-math.test.js` 编写并通过单元测试；
2. **第二步（修复缺陷 2 连线断裂）**：在 `src/client.js` 中为 SVG 追加 `overflow: visible` 并接入智能算法；
3. **第三步（修复缺陷 1 工具栏排版）**：在 `src/client.js` 中增加防挤压样式与中屏左对齐/小屏错层响应式策略；
4. **第四步（全面回归）**：运行全量 `npm test`，确认所有测试通过，编写并输出 `CANVAS_UI_FIX_REPORT.md`。
