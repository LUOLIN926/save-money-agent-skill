# Save Money Model Router

[English](README.md)

一个为 Claude Code 编码计划增加“省钱模型路由”的插件。

它包含：

- 规划 skill：`/save-money-model-router:route-models`
- 只读路由顾问 agent：`model-routing-advisor`
- 一个静态可视化编辑器，用来填写模型价格、缓存计费、能力评分和任务结果行
- 一份 JSON 模型目录，用来记录缓存命中/未命中的输入价格、输出价格、速度、上下文能力和编码/推理/审查能力评分
- 一份项目内任务结果日志模板，用来持续记录模型使用、缓存命中率、成本和人工效果评分

这个插件主要用于 Plan Mode 和实现前规划。它会帮助 Claude Code 判断：当前任务是否可以交给便宜、快速的模型，是否需要均衡模型，或者是否应该把高能力模型留给架构、安全敏感变更、复杂调试和最终审查。

## 它能做什么

当你在编码任务中调用这个 skill 时，它会优先读取：

```text
save-money-model-router/skills/route-models/references/model-catalog.json
```

然后根据任务情况打分，并在计划中加入 `Model Routing` 段落。Markdown 模型表是可读镜像和 fallback。

该段落包含：

- `Task class`
- `Selected model(s)`
- `Why this is sufficient`
- `Agent/delegation plan`
- `Cost/latency posture`
- `Escalation triggers`

它既支持单模型选择，也支持多模型分工。例如：先用便宜模型做大范围仓库探索，再用均衡模型实现，最后只在高风险审查阶段升级到更强模型。

每次任务结束后，skill 会要求记录或提醒你记录：

- 实际使用的模型
- 缓存未命中输入 tokens 和缓存命中输入 tokens
- 缓存命中率
- 输出 tokens
- 预估成本
- 是否发生升级或返工
- 人工效果评分，范围为 1 到 5
- 一条用于未来路由改进的简短经验

## 为什么需要它

编码 agent 很容易默认使用更强、更贵的模型，即使任务只是一个小改动。这个插件把模型选择显式放进计划里，让成本、速度和质量之间的取舍在动手前就变得可审阅。

模型目录是手动维护的，这是有意设计。价格和供应商可用性经常变化，所以插件不会实时抓取价格，也不会在价格为空时编造精确成本。

任务结果日志负责形成反馈闭环：如果便宜模型在相似任务上持续得到高分，之后就可以继续优先选择它；如果它经常导致返工或低评分，之后就更早升级到更强模型或增加审查阶段。

## 本地安装与测试

在本仓库根目录运行：

```bash
claude --plugin-dir ./save-money-model-router
```

然后在 Claude Code 中调用：

```text
/save-money-model-router:route-models
```

校验插件：

```bash
claude plugin validate ./save-money-model-router --strict
```

## 可视化编辑器

用浏览器打开：

```text
save-money-model-router/assets/model-catalog-editor.html
```

编辑器支持：

- 新增、编辑、删除模型行
- 填写缓存未命中输入价格、缓存命中输入价格和输出价格
- 编辑速度、上下文、能力评分、优势、避免场景和可用性
- 导入和导出 `model-catalog.json`
- 浏览器支持 File System Access API 时直接保存，否则下载 JSON 文件
- 生成 `model-catalog.md` 的 Markdown 镜像
- 生成 `.claude/model-routing-outcomes.md` 的任务结果行

## 模型目录

结构化真源：

```text
save-money-model-router/skills/route-models/references/model-catalog.json
```

可读镜像：

```text
save-money-model-router/skills/route-models/references/model-catalog.md
```

初始示例行包含 `haiku`、`sonnet` 和 `opus`。JSON 价格为空时是 `null`，Markdown 中显示为 `TODO`。当你希望插件输出精确成本时，需要手动填入缓存未命中输入价格、缓存命中输入价格和输出 token 价格。

标记为 `manual` 的模型默认只用于规划参考。除非你的 Claude Code 环境已经可以实际调用该模型，例如已经配置 Claude Code Router，否则插件不会把它当作可直接执行的选择。

## 任务结果日志

为了让模型选择持续改进，建议在项目内维护：

```text
.claude/model-routing-outcomes.md
```

模板在：

```text
save-money-model-router/skills/route-models/references/usage-log-template.md
```

之后规划相似任务时，skill 会把近期结果作为模型选择的辅助依据。

## Claude Code Router

这个插件不依赖 Claude Code Router。它只负责在计划中产出模型路由决策。

如果你之后配置了 Claude Code Router，可以把外部供应商模型加入模型目录，并根据你的本地环境把它们标记为可用。

## 许可证

MIT
