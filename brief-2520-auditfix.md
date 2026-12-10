# 任务：v2.5.20 构建自检误报修复（小改，双树，只改源码写法、不动审计）

## 背景（小秋已在本机实跑定位完毕，结论确定，不需要你重新诊断）

小秋在本机跑通了 `npm run build:client`，esbuild 产出正常，但构建内置静态自检 `assertBundleAuditPasses` 拦下写盘，只报一条：

```
发现未受 typeof 保护的 window.require 访问: @3900
```

已定位：这是**误报**。产物第 3899–3900 行来自 `src/canvas-reactflow.js:142-143`：

```js
if (typeof window !== "undefined" && window && typeof window.require === "function" && !chain.includes(window.require)) {
  chain.push(window.require);   // <-- 3900 行，被审计判为未受保护
}
```

该访问实际受同一 if 条件的 `typeof window.require === "function"` 保护，只是访问点在下一行、审计的同行启发式没认出来。**决定：不改审计（严格性保留），改源码写法**——把这类两行式写法改成本代码库已有的单行三元式（如 `src/client.js:364` 的写法），语义完全不变。

## 要改的（两棵树都要：`~/workspace/agy/dsh-winetoken` 与 `~/workspace/agy/dsh-winetoken-public`）

1. `src/canvas-reactflow.js`（约 142–143 行，`hydrateSiblingModules` 内）：
   改为先单行求值再入链，形如：
   ```js
   const winReq = (typeof window !== "undefined" && window && typeof window.require === "function") ? window.require : null;
   if (winReq && !chain.includes(winReq)) chain.push(winReq);
   ```
   （变量名可按上下文调整；保持原有语义：仅当 window.require 是函数且不在 chain 中才加入。）
2. `src/client.js`（约 176–177 行，兜底 require 的 chain 构建处）：同样的两行式 `if (...) { chain.push(window.require); }`，按同一方式改成单行三元式，防自检下一轮换个位置再报。
3. 改完通读一遍两个文件里所有 `window.require` 出现处，确认其余都是单行三元/同行 typeof 形式（如 client.js:364、459 应已是），不要遗漏其他两行式。

## 纪律

- 只改上面点名的写法，**不许改 `scripts/build-client.cjs` 的审计逻辑**，不许改任何其他逻辑、字符串、顺序。
- 不跑构建/测试（本机 shell 不可用，照旧）；dist 不动。
- 完成后在 `~/workspace/your_files/v2.5.20-实施交付说明.md` 末尾追加一节「审计误报修复（2026-11-30）」：列出两棵树各改了哪几处（文件+行号+改法），并声明审计未改动。
