# 任务：v2.5.20 冷启动一处多余 console.error 修复（小改，双树）

## 背景（小秋已在本机实跑定位，证据确定，不需要重新诊断）

审计误报修复后，小秋在本机完成了构建与全量测试：

- `npm run build:client` 通过，静态自检全绿（0 裸 require、0 相对 require、seed 仅 react/react-dom/react/jsx-runtime），新 dist 1,255,501 字节。
- `npm test`：**225 个用例 222 过、3 挂**。挂的 3 个（`tests/client-bundle-artifact.test.js` 的 Test 1、Test 3、Test 6）**失败原因完全相同且只有一个**：断言冷启动 `consoleErrors.length === 0`，实际为 1。
- 小秋用测试桩（`runWebBootBundle` + 真实 seed）复现并抓到了那条 error 的原文：

```
[WineToken CanvasReactFlow] 视频组件加载失败 (./canvas-video.js): Error: Dynamic require of "./canvas-video.js" is not supported
```

即：`src/canvas-reactflow.js` 在加载 `./canvas-video.js` 时，先走了一条会被 esbuild 转成抛错桩的动态 require 路径，抛 `Dynamic require of "./canvas-video.js" is not supported`，被 catch 后打了 console.error，再降级到打包表路径。而 Test 4 已证明 `./canvas-video.js` 经打包表（`__WINETOKEN_BUNDLED_SIBLINGS__` / 兄弟注册表）完全可达、CanvasVideoUtils 可用——所以这是**加载顺序问题**：打包表里明明有货，却先去撞必抛的动态 require。

## 要改的（两棵树：`~/workspace/agy/dsh-winetoken` 与 `~/workspace/agy/dsh-winetoken-public`）

1. 定位 `src/canvas-reactflow.js` 中打印 `视频组件加载失败 (./canvas-video.js)` 的加载路径，把顺序改对：
   - **先查打包表/兄弟注册表**（`globalThis.__WINETOKEN_BUNDLED_SIBLINGS__` 与该文件已有的 sibling 注册表机制，如 `RF_SIBLING_REGISTRY` / `loadSiblingModule` 的打包命中路径）：命中就直接用，**不许再尝试那条动态 require**。
   - 动态 require 只保留为打包表未命中时的最后兜底（维持现状的降级语义）；真正失败时仍旧 console.error，不许改回静默吞错。
   - 若同一文件里其他兄弟模块（canvas-export、xyflow.factory 等）有同样的"先撞动态 require 再查打包表"顺序，一并按同一原则改对。
2. 语义红线：改动前后，`./canvas-video.js` 在"打包表命中"场景下必须零 console.error 完成加载；宿主真实 require 场景（非打包）行为不变。

## 纪律

- **不许改测试**（零 console.error 断言保留），不许改 `scripts/build-client.cjs` 审计，不许动 dist。
- 不跑构建/测试（本机 shell 不可用）；改完小秋在本机重跑关卡验证。
- 完成後在 `~/workspace/your_files/v2.5.20-实施交付说明.md` 末尾再追加一节「冷启动 console.error 修复（2026-11-30）」：写明根因（加载顺序）、两棵树各改了哪几处（文件+函数+改法）。
