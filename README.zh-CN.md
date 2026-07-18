# Save Money Model Router

[English](README.md)

[![CI](https://github.com/LUOLIN926/save-money-agent-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/LUOLIN926/save-money-agent-skill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js 18.18+](https://img.shields.io/badge/Node.js-18.18%2B-339933.svg)](https://nodejs.org/)
[![Version](https://img.shields.io/badge/version-0.3.0-blue.svg)](CHANGELOG.md)

一个由 Codex 主导的编码任务规划与多模型 Agent 编排 skill/plugin。Codex 始终负责需求、计划、拆解、路由与集成决策；Codex、Claude Code、Qoder 或显式配置的 Generic CLI 只执行边界明确的实现、测试或独立审查任务。

工作流：

```text
评估 → 计划 → 一次批准 → 准备 → 执行 → 验证 → 跨模型审查
     → 修复（最多 2 轮）→ 隔离集成 → 评分 → 经验回灌
```

v0.3.0 保留 Claude Code 命令 `/save-money-model-router:route-models`，并通过 `.codex-plugin/plugin.json` 与 `skills/route-models/agents/openai.yaml` 提供 Codex 包装。

## v0.3.0 能力

- 对八个维度分别按 0–3 分评估，将任务分为 Tiny、Standard、Hard、Critical。
- 路由前探测安装、认证、CLI 版本、模型访问、上下文、角色能力与风险限制。
- 先满足质量和安全门槛，再选择成本最低的合格路线。
- 委派前强制生成详细任务书与测试书；交付后强制生成结构化结果与交付报告。
- 写任务在隔离 Git worktree 中执行，运行精确验证命令，进行身份盲化独立审查，只将已验证提交集成到专用分支。
- 只有总分至少 80/100、所有必需测试通过且没有 High/Critical 问题时才完成。
- 项目内保存完整证据，可选把匿名聚合结果写入用户级历史，用于后续路由。
- 可选同步 Artificial Analysis 模型评测，生成按角色划分的能力画像，并在候选证据可比时先判断能力适配、再比较成本。

下游 Agent 不能替代 Codex 制定计划，也不能静默扩大已批准范围。

## 运行要求与执行器可用性

- `scripts/router.mjs` 需要 Node.js `18.18+`，运行时零第三方依赖。
- 写任务需要支持 worktree 的 Git。
- 执行阶段至少需要一个已安装且已认证的 CLI 路线；计划仍由 Codex 完成。
- 同步外部评测时可选配置 `ARTIFICIAL_ANALYSIS_API_KEY`；密钥只保留在环境变量中，插件不会保存。

| 执行器 | 目录行为 | 重要限制 |
| --- | --- | --- |
| Codex | 运行时探测 | GPT-5.6 Sol/Terra/Luna 目录项要求 Codex CLI `0.144.0+`，且账号必须具备访问权。 |
| Claude Code | 运行时探测 | `haiku`、`sonnet`、`opus` alias 取决于当前账号和配置。 |
| Qoder | 可选、运行时探测 | 插件不会安装 Qoder；tier 会探测，易变的具体模型 ID 必须运行时确认。 |
| Generic | 仅人工配置 | 必须验证绝对 executable、参数数组、输出解析与能力；不会隐式调用 shell。 |

GLM-5.2 Claude Code profile 与 `qwen3.7-plus` Qoder 条目只是人工配置示例，不代表已经安装或可用。插件不会创建供应商 profile，也不管理 API Key。

查看实际可用性：

```bash
node save-money-model-router/skills/route-models/scripts/router.mjs doctor
```

普通探测绝不会调用付费模型。确认某个动态模型路线时，必须同时设置环境开关并显式指定模型：

```bash
SAVE_MONEY_ROUTER_ENABLE_PAID_SMOKE=1 \
  node save-money-model-router/skills/route-models/scripts/router.mjs doctor \
  --paid-smoke <model-key> --json > doctor-report.json
```

`assess` 也支持同样的 `--paid-smoke`，或读取 `--doctor-report doctor-report.json`。评估结果会把与目录 hash 绑定的执行器/模型证据写入计划；`prepare` 和 `resume` 会重新探测执行器，并拒绝目录、供应商、版本、profile 或访问状态漂移。

## Artificial Analysis 能力证据

通过官方结构化 API 同步用户级缓存，再在目录编辑器中把具体路线映射到 Artificial Analysis 的稳定模型 ID：

```bash
ARTIFICIAL_ANALYSIS_API_KEY=... \
  node save-money-model-router/skills/route-models/scripts/router.mjs \
  benchmarks sync artificial-analysis

node save-money-model-router/skills/route-models/scripts/router.mjs \
  benchmarks status artificial-analysis
```

默认使用免费接口；只有 API key 具备 Pro 权限时才显式增加 `--tier pro`。规范化快照保存在 `~/.codex/model-routing/benchmarks/artificial-analysis.json`，7 天内为新鲜，30 天内可带过期警告继续使用。可通过 `assess --benchmark-snapshot PATH` 指定快照，或用 `--ignore-benchmarks` 对单次计划禁用外部证据。

外部得分不能启用不可用模型，也不能降低安全、测试、独立审查或历史门槛。动态 alias 与 Qoder tier 在底层模型和 effort 未确认前保持未映射。Artificial Analysis 价格只作为来源证据，不当作 Codex、Claude Code 或 Qoder 的订阅成本。

数据来源：[Artificial Analysis](https://artificialanalysis.ai/)。参见 [Data API 文档](https://artificialanalysis.ai/data-api/docs)与 [Coding Agent Index 方法](https://artificialanalysis.ai/methodology/coding-agents-benchmarking)。

## 生命周期与批准

在 Plan Mode 中，skill 只做只读仓库探索、`doctor`、`assess` 和目录校验，输出决策完整的计划与 `Model Routing` 段落，然后停在一次显式批准门。批准前不会创建 `.agent-routing/`、worktree、分支或实现改动。

批准与规范化计划的 SHA-256 绑定。范围、接口、安全、权限或测试发生实质变化时，旧 hash 失效并返回规划。

批准后，每个委派任务都必须收到：

- `task-brief.md`：目标、已确认决策、上下文、范围/非范围、允许路径、接口、依赖、验收、权限和升级条件。
- `test-plan.md`：精确命令、场景、失败用例、预期证据和防伪规则。
- `task.json`：与两份文档一致的机器契约和强制输出 schema。

每个实现/测试 Agent 必须返回 `result.json` 和 `delivery-report.md`；审查 Agent 必须返回 Markdown 与 JSON scorecard。完整协议由 [`SKILL.md`](save-money-model-router/skills/route-models/SKILL.md) 直接链接。

## CLI

用命令帮助查看当前精确参数：

```bash
node save-money-model-router/skills/route-models/scripts/router.mjs <command> --help
```

公开命令：

```text
doctor
assess
prepare --approved-plan-hash <sha256>
run
status
cancel
resume
score
history summarize
history import-md
catalog validate
catalog sync-md
benchmarks sync artificial-analysis
benchmarks status artificial-analysis
benchmarks validate
```

`doctor`、`assess`、`status`、`history summarize`、`catalog validate` 是只读命令。会修改状态的准备/执行/历史/目录命令将创建或更新运行/源码产物，并在适用时要求已批准 run。

`run` 会执行 DAG，并自动继续完成客观验证、独立评分、最多两轮修复、隔离集成和集成检查；`score` 仍可用于对保留的 run 进行显式重新评分。

## 本地安装与测试

### Codex skill 开发

把 skill 目录复制或软链接到 Codex skills 目录，然后重启 Codex：

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
ln -s "$(pwd)/save-money-model-router/skills/route-models" "${CODEX_HOME:-$HOME/.codex}/skills/route-models"
```

使用 `$route-models` 调用。包级 `.codex-plugin/plugin.json` 采用当前最小 `skills` manifest 字段，可通过 Codex marketplace 分发。当前 Codex CLI 从已配置 marketplace snapshot 安装插件，不接受任意插件目录作为直接安装参数。

### Claude Code 兼容

```bash
claude --plugin-dir ./save-money-model-router
```

然后调用：

```text
/save-money-model-router:route-models
```

本地校验：

```bash
python3 "${CODEX_HOME:-$HOME/.codex}/skills/.system/skill-creator/scripts/quick_validate.py" \
  save-money-model-router/skills/route-models
claude plugin validate ./save-money-model-router --strict
node save-money-model-router/skills/route-models/scripts/router.mjs catalog validate
node --test save-money-model-router/skills/route-models/scripts/tests/*.test.mjs
```

第一条与最后一条要求相应开发工具/测试已存在。默认不会调用任何真实付费模型做 smoke test。

## 安全模型

- Adapter 始终通过 executable + 参数数组启动进程，`shell: false`；prompt 不会再次按 shell 解析。
- 写任务使用独立 worktree/分支；允许路径重叠的任务串行。
- 不复制、stash、reset 或 clean 用户未提交修改；计划依赖这些修改时进入阻塞。
- 只集成到 `codex/orchestrator/<run-id>/integration`；不合并到用户分支、不 push、不建 PR、不部署。
- 目录和编辑器没有 Key 输入字段；供应商配置由用户管理。
- 日志与全局历史会移除凭据、认证头、敏感环境值、仓库身份、prompt、代码、diff 与 session/commit ID。
- 客观测试证据优先于模型判断；省钱不能绕过测试、审查或安全策略。

## 运行产物与经验历史

项目完整证据保存于：

```text
.agent-routing/runs/<run-id>/
```

其中包含 `approved-plan.json`、`approved-runtime-plan.json`、不可变计划 hash、`plan.json`、`state.json`、任务/测试交接、身份盲化的 `evidence-package.md`、事件、patch/commit、验证证据、交付报告、任务与汇总审查 scorecard、`integration-result.json`、集成元数据与项目 outcome。本仓库只忽略根目录运行时 `.agent-routing/`；嵌套的源码 fixture 仍可跟踪。

可选用户级匿名经验保存于：

```text
~/.codex/model-routing/outcomes.jsonl
```

只记录匿名任务特征、角色/路线、质量、客观测试结果、返工、成本/用量、时延与升级。可在目录策略中关闭。至少有 3 个相似真实样本后才影响路由，并使用 5 个虚拟先验样本与 90 天半衰期；历史永远不能降低安全门槛。

`.claude/model-routing-outcomes.md` 仅保留为旧日志导入和可读导出，JSONL 才是真源，人工 `1–5` 分是可选字段。

## 目录编辑器

在浏览器打开 [`save-money-model-router/assets/model-catalog-editor.html`](save-money-model-router/assets/model-catalog-editor.html)。编辑器维护/import/export v2.1 executor、模型/profile、路由门槛和历史数据；可导入本地 Artificial Analysis 快照、维护稳定 ID 映射、按角色和任务等级计算百分位适配、查看新鲜度，并生成 Markdown 镜像。动态 Claude alias 与 Qoder tier 在底层模型身份确认前会保持显式未映射。编辑器不提供 Secret/API Key 输入框，也不从浏览器调用 API。

结构化真源：[`model-catalog.json`](save-money-model-router/skills/route-models/references/model-catalog.json)。可读镜像：[`model-catalog.md`](save-money-model-router/skills/route-models/references/model-catalog.md)。

## 设计参考

实现依据当前一手资料，包括 [Codex 子 Agent](https://learn.chatgpt.com/docs/agent-configuration/subagents)、[结构化 `codex exec`](https://learn.chatgpt.com/docs/developer-commands?surface=cli#cli-codex-exec)、[GPT-5.6 的 Codex 最低版本](https://help.openai.com/en/articles/20001354-gpt-56-in-chatgpt)、[OpenAI 模型 ID 与价格](https://developers.openai.com/api/docs/models)、[Qoder 非交互 CLI](https://docs.qoder.com/en/cli/using-cli)、[Qoder 模型选择](https://docs.qoder.com/en/cli/model)、[Z.AI 的用户自管 Claude Code 配置](https://docs.z.ai/devpack/tool/claude)以及 [Artificial Analysis Data API](https://artificialanalysis.ai/data-api/docs)。

Adapter、worktree 隔离和 verifier 闭环还参考了开源项目 [OpenAI Codex Claude 插件](https://github.com/openai/codex-plugin-cc)、[Agent Orchestrator](https://github.com/AgentWrapper/agent-orchestrator)和 [Agent-as-a-Router / ACRouter](https://github.com/LanceZPF/agent-as-a-router)。这些只是设计参考，不是运行时依赖。

## 开源项目

Save Money Model Router 以 MIT License 在 GitHub 公开开发。

- 提交代码或工作流变更前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 在 Issue、Review 和 Discussion 中遵守 [行为准则](CODE_OF_CONDUCT.md)。
- 安全漏洞请按照 [SECURITY.md](SECURITY.md) 私下报告。
- 使用和排障说明见 [SUPPORT.md](SUPPORT.md)。
- 版本历史见 [CHANGELOG.md](CHANGELOG.md)。

欢迎贡献新的执行器适配器、更安全的验证、schema 演进、路由评测、文档与兼容性 fixture。禁止提交供应商凭据、私有 prompt/代码或生产 run 产物。

## 许可证

[MIT](LICENSE) © 2026 LIN。
