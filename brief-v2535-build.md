# 执行单：DSH 插件 v2.5.35——账户中心密钥回填改走 remote.credentials（build）

## 授权与前置

- 三秋 2026-12-07 13:58 令「修这个插件 bug」；plan 单已完工（`~/.opencode/plan/DSH-configEditor回填修复计划-20261207.md`，先读它）；真机只读探测已完成（结论见下，证据在三秋 14:29 的主聊天回报，本单转述关键事实）。本单是 build：改代码 + 测试 + 打包，**停在发版前**交账。
- 基线三处本轮不动（无阵容变更）。版本号 v2.5.34 → **v2.5.35**。

## 已坐实的事实（不要再查一遍，直接用）

1. `configEditor` 只在 boot/host 侧 provide（`@deepseek-ai/dsh-config-editor`，Node 依赖）；客户端 ctx.get('configEditor') **恒为 undefined**——客户端那条桥（`src/client.js:11528-11566`）结构性不可用，plan 的嫌疑 A 定案。
2. 宿主半边 `src/sync.js` 在宿主 ctx 用 configEditor 是好的，**不要动 sync.js 的这条路**。
3. 客户端等价通道（客户端 0.2.2-rc.2 实证存在）：`ctx.remote.credentials.set(ref, value)` / `unset(ref)` / `describe(refs)`，写 `~/.dsh/.credentials.yaml` 的 refs；另有 `ctx.remote.settings.mutate('llm-pi-ai', ops, revision)`（内部走 SettingsController → configEditor.edit）。
4. winetoken provider 在宿主 profile 里**只有 `apiKeyEnv: WINETOKEN_API_KEY`、没有字面 apiKey**；宿主取值优先级：`.credentials.yaml` > 进程环境 > cwd/.env > $DSH_HOME/.env。故**写 key 的正解通道 = remote.credentials.set('WINETOKEN_API_KEY', key)**。
5. 现状危害已发生：宿主在用的 key 与账户中心本地保存的 key **不是同一把**（哈希前缀不同，双方均实测）。修复后用户再保存一次即应收敛。
6. 客户端 `ctx.get` 查不到返回 undefined 不抛错；`ctx.remote.*` 是客户端服务表里的 Remote 命名空间。

## 改动清单（只动客户端侧，`src/client.js` 为主）

1. **桥重写**：`apply(ctx)` 里装的 `window.__winetoken_provider_config_bridge` 改为基于 `ctx.remote.credentials`：`setApiKey(key)` → 调用时现解析 `ctx.remote.credentials`（不许在 apply 时把服务对象闭包缓存死——plan 1.1 的教训），`await set('WINETOKEN_API_KEY', key)`；`clearApiKey()` → `unset('WINETOKEN_API_KEY')`。返回结构化结果 `{ ok, reason }`，reason 用枚举：`ok` / `no-remote-credentials` / `credentials-threw`（附原始 message 摘要）/ `no-entry` 等按实际分支定。
2. **saveKey 通道账目如实化**（plan ③ 的 ②③）：新增 `hostKeyStillOld` 字段——当且仅当所有宿主通道都失败时为 true；warning 文案改成两行如实版：第一行说清「宿主仍在用旧密钥，对话不会切换」，第二行给补救动作（重启客户端后宿主同步、或在宿主设置页手动填）。UI 按字段渲染，不再拼一句含糊的 reason。credentials 通道成功 ⇒ `hostReceived=true`、正常成功返回。
3. **clearKey 出声**（plan ③ 的 ④）：清钥匙时同步走 `unset`，失败必须在 UI 给出提示，不许静默 catch。
4. **顺带核查**：`saveKey` 第 3 步的 `window.__winetoken_remote_credentials` 通道是谁装的、背后通到哪——若它与新桥重复或同样是死路，在交账里说明并给出合并/保留建议（本单只许按「保留现状 + 新桥兜底」处理，不许擅自删它）。
5. **不许动**：sync.js 宿主链、基线三处、模型白名单门、其他面板功能。

## 测试（补 plan 1.4 的缺口）

- 新增用例必须**从真实 `apply(ctx)` 走通**：ctx 桩按真机客户端服务表建模（**没有 configEditor**；`remote.credentials` 分「在」「不在」两版），断言：①credentials 在 → setApiKey 成功且 saveKey 返回 hostReceived=true；②credentials 不在 → local-only + hostKeyStillOld=true + 两行文案；③clearKey 在 unset 抛错时 UI 有提示；④回归：既有全套测试（含双树/产物测试）全绿。桩不许用万能 require（项目铁律）。
- 跑全套测试，结果数字写进交账。

## 打包与交账

- 按项目既有流水线 bump 版本到 2.5.35 并产出 dist 产物；`scripts/release.cjs` 的文案还停在 v2.5.31（plan 已指出），本单把发版说明更新为 v2.5.35 的内容，但**不要真的执行发版/部署**，停在产物就绪。
- 交账写 `~/workspace/your_files/DSH插件v2.5.35修复执行-20261207.md`：改动点（文件/函数级）、通道账目变化、测试结果（数字）、dist 产物路径与校验值、未决/建议（含第 4 条的核查结论）、末行最终状态。
- 同步回 Drive 对应项目文件夹（项目铁律）。

## 纪律

- 不发版、不部署、不动服务器；不碰付费渠道。
- 任何密钥值不许进代码、测试夹具、交账（用假 key）。
- 有疑问回小秋，不许向三秋发 question，不许自行拆单。
- 增量落盘：先写交账骨架再逐节补。
