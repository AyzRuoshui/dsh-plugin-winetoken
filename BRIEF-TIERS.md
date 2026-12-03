# BRIEF：插件模型档位与上下文配置审计修正

项目：dsh-winetoken 插件（本地树为唯一准本）。模型名单（27 个）已定案，**不增删模型**，本任务只修每个模型的「推理档位 reasoningEfforts」与「上下文配置 contextWindow / maxTokens」。

## 现状与已知问题

- 模型配置不止一处：`cordis.patch.yml`（providers.winetoken.models）和 `src/parser.js`（硬编码表）都带有每模型的 contextWindow/maxTokens/reasoningEfforts；`src/patch-engine.js`、`src/index.js` 可能也有。先找出**所有**承载这三项配置的位置，修正后各处数值必须完全一致。
- contextWindow 被大面积盖成 1048576（1M），明显是填充值，不是各模型真实上限。
- maxTokens 有不合理值：如 deepseek-v4.1-flash / -free 的 393216（384K 输出不可信）。
- 档位集合不一致：有的模型有 max 档、有的没有，没有成文规则。parser.js 里对 claude-opus 已有注释「200K 上下文，严禁虚标为 1M 避免超额崩溃」——这条原则适用于全部模型。

## 修正标准

1. **contextWindow 不得超过该模型所属家族的真实上下文上限。** DSH 按这个值做上下文管理，虚标会导致向上游发送超长上下文而失败。家族真实值以该模型家族公开规格为准（如 Claude 家族 200K、Kimi K2 家族 256K 等，自行查证并在报告中注明依据）。
2. **maxTokens 不得超过家族真实最大输出。** 没有任何家族支持 384K 输出，这类值必须改掉。
3. **档位只保留上游真正认的：**
   - gemini-3.8-flash：low/medium/high 是真实存在的上游变体（wb-hub 按档位映射），**不得加 max**。
   - 其余模型：按其渠道/家族判断。若没有任何上游认 `max` 这一档，删掉 max；同一家族内档位集合保持一致，除非报告中写明理由。
   - 顺带查清插件发请求时 reasoning effort 是怎么传给上游的（代码路径写进报告）；若某个档位值会被原样发给会拒绝未知值的上游，在配置层收掉该档位。
4. 真实规格不可考的模型（别名/未来型号）：用其家族公开值；仍无依据的，用保守值并在报告中标注「保守估计」。**禁止默认盖 1M。**
5. 图像/视频模型（gpt-image-2.6-flare、gpt-image-2.6-sunburst、grok-imagine-image-2.0、grok-imagine-video-1.5、MiniMax-H3 等）也检查一遍是否有类似的档位/上下文类字段：有就按同样标准修，没有就在报告中注明「无此类配置」。

## 交付物

1. 全部配置位置修正完毕、数值一致。
2. `npm test` 全绿（基线 115/115；若某测试写死了旧的错误数值，改测试并在报告中说明）。
3. 报告 `TIER_CONTEXT_AUDIT.md`：逐模型表格（模型 / 字段 / 改前 / 改后 / 依据），加一节「effort 上行方式与风险」。

## 红线

- 不发布、不 push、不改版本号。
- 代码注释用中文，零 emoji。
- 只动档位与上下文配置及直接相关代码；发现名单之外的问题写进报告，不要顺手改。
