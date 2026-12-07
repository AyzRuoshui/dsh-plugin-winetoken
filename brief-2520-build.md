# 任务：按已批准的方案 C 实施 v2.5.20 修复（build 阶段，双树）

诊断与修复计划已由小秋审过并批准，全文在 `~/workspace/your_files/v2.5.19-require-诊断与修复计划.md`——先完整读它，严格按其第二节（方案 C）与第三节（测试补强）实施，不许自行换方案。根因一句话：esbuild `format:'cjs'` + `external: SEED_WORDS` 把第三方包对 seed 的 import 改写成裸 `require(...)`，而宿主以浏览器 ESM 加载产物、全局无 `require`，且 bundle 入口在 factory 执行前就急切初始化了 `@xyflow/react`。

## 实施范围（两棵树都要改，内容保持一致）

- 主树：`~/workspace/agy/dsh-winetoken`
- 公开树：`~/workspace/agy/dsh-winetoken-public`（保持其既有脱敏差异策略不动）

按计划逐项落实：

1. `src/vendor/xyflow.entry.js`：顶层只留 CSS 字符串引入，`@xyflow/react` 延迟到 `initXyFlow()` 内 `require` + 模块级缓存。
2. `scripts/build-xyflow.cjs`：同步改模板/去掉覆写 `xyflow.entry.js` 的逻辑（计划风险 3），防回退。
3. `src/client.js`：`factory(require)` 入口与 `ensureSiblingModules` 第一时间写 `globalThis.__WINETOKEN_HOST_REQUIRE__`；初始化失败改 `console.error` 不再静默吞（遵守 loader-guard/noload-factory 的静态守卫，不引入任何裸相对 require）。
4. `src/canvas-reactflow.js`：删第 71 行顶层裸 `require('react')`；`hydrateSiblingModules` 同步写 `__WINETOKEN_HOST_REQUIRE__`；`initXyFlow` 失败打日志。
5. `scripts/build-client.cjs`：以 `hostSeedBridgePlugin` 替代 `external: SEED_WORDS`（虚拟模块经 `__WINETOKEN_HOST_REQUIRE__` 取 seed，产物内零裸 require 文本）；加 fail-closed 的 onResolve 防泄漏门禁；`format` 改 `iife`；加 `define: { 'process.env.NODE_ENV': '"production"' }`；构建后内置静态自检（0 相对 require、0 裸 require、seed 目标全 ∈ 白名单），自检不过构建失败。
6. 测试补强（计划第三节全量）：`tests/helpers/host-require-stub.cjs` 新增二阶段 `runWebBootBundle`（阶段 1 沙箱严禁注入 require/module/exports）；`tests/client-bundle-artifact.test.js` 删除 sandbox.require/module/exports 注入，Test 1/2 改二阶段，Test 3 改渲染产物内部 `StudioPage`（不再 realRequire 源码替身），Test 5 升级为全量 require 调用点词法审计，新增 Test 6 无 Buffer 沙箱探测；`tests/fixtures/canvas-client-probe.cjs` 去掉万能 fakeRequire 透传与 swallow-all Proxy。
7. 双树 `package.json` 版本升到 `2.5.20`；双树 `release.cjs` 的版本标题/说明按 2.5.20 更新（描述：修复浏览器 ESM 环境下 require is not defined 导致插件无法激活的问题，画布恢复）。

## 纪律与边界

- **不要试图跑构建或测试**：本机 shell 不可用（已知故障），`dist/client.js` 的重新生成与全量测试由外部关卡（Cue）执行。你只改源码/脚本/测试/版本文件，**不要手改 dist/client.js**，也不要因为跑不了构建就跳过任何一项改动。
- 测试文件改完后，在交付说明里明确写出：新测试桩对旧产物（v2.5.19 的 dist）应当如何红灯复现 `ReferenceError: require is not defined`（供外部关卡先验红、再验绿）。
- 不许动 cordis.patch.yml / parser.js / patch-engine.js 的聊天基线（本次与模型阵容无关）；不许动 cordis.patch.yml 的插件注入段结构。
- 完成后写一份交付说明到 `~/workspace/your_files/v2.5.20-实施交付说明.md`：逐文件列出两棵树各改了什么（文件 + 改动摘要）、哪些计划项已落实/未落实及原因、给外部关卡的验证清单（先红后绿的顺序、构建命令、测试命令、产物静态审计期望结果）。
