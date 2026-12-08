# 任务：v2.5.19 真机验收失败——只读诊断 + 出修复计划（plan 阶段，不许改任何代码）

## 背景

dsh 插件 v2.5.19（单文件打包版）刚在三秋的 Windows 真机上验收，**失败**。验收由他电脑上的 AI 助手执行（全新 profile + 真实 profile 双复现），原始证据如下：

```
ReferenceError: require is not defined
    at node_modules/@xyflow/react/dist/esm/index.js (dsh-app://app/plugins/??@winetoken/dsh-plugin-winetoken/client.js&rev=8452716ccd8d:15621:5)
    at __init (...:10:58)
    at src/vendor/xyflow.entry.js (...:16635:5)
    at __require (...:17:52)
    at dsh-app://app/plugins/??@winetoken/dsh-plugin-winetoken/client.js&rev=8452716ccd8d:27855:18
配套警告：
web boot: warning: 1 entry did not activate
@winetoken/dsh-plugin-winetoken: import failed (see console for the import error)
```

后果：插件页显示"运行中"，但 client.js 导入即失败，画布/创作工坊完全没有注入（.react-flow 节点数=0），视频生成无入口。日志中**没有** "Buffer is not defined"——Buffer 那关是过的，死在这个 require 上。

对方助手的初步方向（供参考，不许直接当结论）：`src/vendor/xyflow.factory.cjs` 内含 `require("react")`；2.5.19 的打包产物在浏览器 ESM 环境执行时触发裸 require。

## 已知铁律（DSH 宿主模块系统，已从宿主源码证实）

- factory 注入的同步 require 只认 11 个 platform seed word（react 系列、@deepseek-ai/cordis、zod 等）、已 materialize 的包记录、其他包登记的 factory。
- 相对路径 require 在生产从未成功过；插件出货形态必须是单个自包含 client.js（构建期打包，seed word 除外零运行时外部 require）。
- 2.5.19 的构建：scripts/build-client.cjs 用 esbuild 把 14 个兄弟模块打包进 dist/client.js，external 只留 seed word。

## 你要交付的（写到 ~/workspace/your_files/v2.5.19-require-诊断与修复计划.md）

1. **确切根因**：读 dist/client.js 的报错位置附近（行 15621、16635、27855 对应的打包内容）与 scripts/build-client.cjs、src/vendor/xyflow.entry.js、src/vendor/xyflow.factory.cjs，指出到底是哪一处代码在运行时求值了一个宿主环境里不存在的裸 `require`，以及为什么构建期没拦住、为什么现有测试（221/221 全绿）没测出来——测试桩的 require 建模与真机差在哪。
2. **修复方案**：给出最小改动方案（改构建配置、给 bundle 注入 require shim、还是换 xyflow 的引入方式——选一并说明取舍），确保：打包产物里除 seed word 外不再出现任何运行时裸 require；seed word 的 require 必须走宿主 factory 注入的那个 require，而不是假设全局 require 存在。
3. **测试补强**：现有测试桩要怎么改，才能在本地复现这一类失败（让"万能 require"桩回归真实宿主语义），新增哪几条断言（例如：扫描 dist 产物中所有 require 调用点并逐一断言其参数 ∈ seed word 集合或已被 bundle 内部解析）。
4. 修复的实施步骤清单 + 风险点 + 发版注意事项（版本号、双树同步照旧规矩）。

## 纪律

- 本阶段只读：不许改 src/、scripts/、dist/、package.json 任何文件；只许写上面那一个计划文件。
- 结论必须落到具体文件与行号证据，不许凭印象。
- 本机 shell 可能不可用（沙箱故障）；文件读写工具正常。用文件工具读大文件时按段读，别整树重读：重点文件就是上面点名的那几个 + dist/client.js 的报错行段。
