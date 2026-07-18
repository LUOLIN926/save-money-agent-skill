# Save Money Model Router

[中文说明](README.zh-CN.md)

[![CI](https://github.com/LUOLIN926/save-money-agent-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/LUOLIN926/save-money-agent-skill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js 18.18+](https://img.shields.io/badge/Node.js-18.18%2B-339933.svg)](https://nodejs.org/)
[![Version](https://img.shields.io/badge/version-0.3.0-blue.svg)](CHANGELOG.md)

A Codex-first skill/plugin that plans and orchestrates coding work across verified CLI agents. Codex remains the planning controller; Codex, Claude Code, Qoder, or an explicitly configured Generic CLI can implement, test, or independently review bounded tasks.

The workflow is:

```text
assess → plan → approve once → prepare → execute → verify → cross-model review
       → repair (up to 2) → isolated integration → score → learn
```

It preserves the Claude Code command `/save-money-model-router:route-models` while also packaging the skill for Codex through `.codex-plugin/plugin.json` and `skills/route-models/agents/openai.yaml`.

## What v0.3.0 does

- Scores eight task dimensions from 0–3 and classifies work as Tiny, Standard, Hard, or Critical.
- Probes installation, authentication, CLI version, model access, context, role capability, and risk limits before routing.
- Uses the cheapest eligible route only after quality and safety thresholds are satisfied.
- Requires detailed task/test documents before delegation and structured result/delivery documents afterward.
- Runs writers in isolated Git worktrees, verifies exact commands, performs identity-blind independent review, and integrates only verified commits into a dedicated branch.
- Completes only at 80/100 or higher, with all required tests passing and no High/Critical finding.
- Stores full project evidence locally and can add a redacted anonymous aggregate to user-global history for future routing.
- Optionally syncs Artificial Analysis model benchmarks, builds a role-specific capability profile, and uses exact model-ID evidence before cost when candidates are comparable.

Codex is the only planner. Downstream agents are implementers, testers, or reviewers; they cannot silently change the approved plan.

## Runtime requirements and executor availability

- Node.js `18.18+` for `scripts/router.mjs` (zero third-party runtime dependencies).
- Git with worktree support for write tasks.
- At least one installed/authenticated CLI route for execution; planning itself remains in Codex.
- An optional `ARTIFICIAL_ANALYSIS_API_KEY` for benchmark synchronization; the key stays in the environment and is never stored by the plugin.

| Executor | Catalog behavior | Important limitation |
| --- | --- | --- |
| Codex | Runtime-probed | GPT-5.6 Sol/Terra/Luna rows require Codex CLI `0.144.0+` and account access. |
| Claude Code | Runtime-probed | `haiku`, `sonnet`, and `opus` aliases depend on the active account/configuration. |
| Qoder | Optional, runtime-probed | The plugin does not install Qoder. Tiers are probed; volatile model IDs require runtime confirmation. |
| Generic | Manual only | Requires an absolute executable, argument array, output parser, and capability validation; no implicit shell. |

The GLM-5.2 Claude Code profile and `qwen3.7-plus` Qoder row are manual examples. They are not claimed installed or usable. The plugin never creates provider profiles or manages API keys.

Run `doctor` to learn what is actually available:

```bash
node save-money-model-router/skills/route-models/scripts/router.mjs doctor
```

Normal probes never call a paid model. To confirm a specific dynamic model route, both the environment gate and explicit model list are required:

```bash
SAVE_MONEY_ROUTER_ENABLE_PAID_SMOKE=1 \
  node save-money-model-router/skills/route-models/scripts/router.mjs doctor \
  --paid-smoke <model-key> --json > doctor-report.json
```

`assess` accepts the same opt-in `--paid-smoke` option or `--doctor-report doctor-report.json`. It embeds catalog-bound executor/model evidence in the plan; `prepare` and `resume` re-probe executors and reject catalog, provider, version, profile, or access drift.

## Artificial Analysis capability evidence

Sync the official structured API into the user cache, then map catalog routes to exact stable Artificial Analysis model IDs in the catalog editor:

```bash
ARTIFICIAL_ANALYSIS_API_KEY=... \
  node save-money-model-router/skills/route-models/scripts/router.mjs \
  benchmarks sync artificial-analysis

node save-money-model-router/skills/route-models/scripts/router.mjs \
  benchmarks status artificial-analysis
```

Free-tier data is the default; add `--tier pro` only when the key has Pro access. The normalized snapshot is stored at `~/.codex/model-routing/benchmarks/artificial-analysis.json`, remains fresh for seven days, and may be used with a stale warning for up to 30 days. Use `assess --benchmark-snapshot PATH` for an explicit snapshot or `--ignore-benchmarks` to disable this evidence for one plan.

External scores never enable an unavailable model or weaken safety, tests, review independence, or history gates. Dynamic aliases and Qoder tiers remain unmapped until their exact model/effort identity is confirmed. Artificial Analysis pricing is source evidence only, not Codex/Claude/Qoder subscription cost.

Data source: [Artificial Analysis](https://artificialanalysis.ai/). See the [Data API documentation](https://artificialanalysis.ai/data-api/docs) and [Coding Agent Index methodology](https://artificialanalysis.ai/methodology/coding-agents-benchmarking).

## Lifecycle and approval

During Plan Mode the skill performs read-only repository exploration, `doctor`, `assess`, and catalog validation. It emits a decision-complete plan and a `Model Routing` section, then stops at one explicit approval gate. No `.agent-routing/` files, worktrees, branches, or implementation changes are created before approval.

Approval is bound to a normalized SHA-256 of the exact plan. A material scope, interface, safety, permission, or test change invalidates the hash and returns to planning.

After approval, every delegated task receives:

- `task-brief.md`: objective, confirmed decisions, context, scope/non-scope, paths, interfaces, dependencies, acceptance, permissions, and escalation rules.
- `test-plan.md`: exact commands, scenarios, failure cases, expected evidence, and non-falsification rules.
- `task.json`: the matching machine-readable contract and required output schema.

Every implementer/tester returns `result.json` and `delivery-report.md`; reviewers return Markdown and JSON scorecards. See the direct protocol references in [`SKILL.md`](save-money-model-router/skills/route-models/SKILL.md).

## CLI

Use command help for the authoritative arguments:

```bash
node save-money-model-router/skills/route-models/scripts/router.mjs <command> --help
```

Public commands:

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

`doctor`, `assess`, `status`, `history summarize`, and `catalog validate` are read-only. Mutating preparation/execution/history/catalog commands create or update runtime/source artifacts and require an approved run where applicable.

`run` executes the DAG and automatically continues through objective verification, independent scoring, up to two repair cycles, isolated integration, and integration checks. `score` remains available to re-evaluate a preserved run explicitly.

## Install and test locally

### Codex skill development

Expose the skill directory in your Codex skills directory (copy or symlink it), then restart Codex:

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
ln -s "$(pwd)/save-money-model-router/skills/route-models" "${CODEX_HOME:-$HOME/.codex}/skills/route-models"
```

Invoke it as `$route-models`. The package-level `.codex-plugin/plugin.json` uses the current minimal `skills` manifest entry and can be distributed through a Codex marketplace. Current Codex CLI releases install packaged plugins from configured marketplace snapshots rather than an arbitrary plugin directory.

### Claude Code compatibility

```bash
claude --plugin-dir ./save-money-model-router
```

Then invoke:

```text
/save-money-model-router:route-models
```

Validate locally:

```bash
python3 "${CODEX_HOME:-$HOME/.codex}/skills/.system/skill-creator/scripts/quick_validate.py" \
  save-money-model-router/skills/route-models
claude plugin validate ./save-money-model-router --strict
node save-money-model-router/skills/route-models/scripts/router.mjs catalog validate
node --test save-money-model-router/skills/route-models/scripts/tests/*.test.mjs
```

The first and last commands require those development helpers/tests to be present. Paid-model smoke calls are never run by default.

## Security model

- All adapter processes receive an executable and argument array with `shell: false`; prompt text is never re-parsed as a shell command.
- Write tasks use separate worktrees and branches. Overlapping write paths serialize.
- Uncommitted user changes are not copied, stashed, reset, or cleaned. A dependency on them blocks the run.
- Integration targets only `codex/orchestrator/<run-id>/integration`; the tool never merges to the user's branch, pushes, opens a PR, or deploys.
- The catalog/editor contains no key fields. Provider configuration remains user-owned.
- Logs and global history redact credentials, auth headers, secret-like environment values, repository identity, prompts, code, diffs, and session/commit IDs.
- Objective test evidence overrides reviewer/model claims. Cost optimization cannot waive tests, review, or safety policy.

## Runtime artifacts and history

Project evidence is stored under:

```text
.agent-routing/runs/<run-id>/
```

It includes `approved-plan.json`, `approved-runtime-plan.json`, immutable plan hashes, `plan.json`, `state.json`, task/test handoffs, identity-blind `evidence-package.md`, events, patches/commits, verification evidence, delivery reports, task and aggregate review scorecards, `integration-result.json`, integration metadata, and the project outcome. This repository ignores only the root runtime `.agent-routing/` directory; nested source fixtures remain trackable.

Optional user-global learning is stored at:

```text
~/.codex/model-routing/outcomes.jsonl
```

It contains anonymous features, role/route, quality, objective test outcome, repairs, cost/usage, latency, and escalation only. It can be disabled in catalog policy. Routing uses history only after three similar real samples, with five virtual priors and a 90-day half-life; history never lowers safety thresholds.

`.claude/model-routing-outcomes.md` remains a legacy import/readable export. JSONL is authoritative, and the human `1–5` score is optional.

## Catalog editor

Open [`save-money-model-router/assets/model-catalog-editor.html`](save-money-model-router/assets/model-catalog-editor.html) in a browser. It edits/imports/exports v2.1 executors, models/profiles, routing thresholds, and history data; imports local Artificial Analysis snapshots, maintains exact stable-ID mappings, calculates role/class percentile fit, displays freshness, validates and mirrors the JSON catalog, and does not provide secret/API-key inputs or make API requests. Dynamic Claude aliases and Qoder tiers stay visibly unmapped until replaced by a confirmed underlying model identity.

Structured truth: [`model-catalog.json`](save-money-model-router/skills/route-models/references/model-catalog.json). Readable mirror: [`model-catalog.md`](save-money-model-router/skills/route-models/references/model-catalog.md).

## Design references

The implementation follows current primary documentation for [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [structured `codex exec`](https://learn.chatgpt.com/docs/developer-commands?surface=cli#cli-codex-exec), [GPT-5.6 Codex minimum versions](https://help.openai.com/en/articles/20001354-gpt-56-in-chatgpt), [OpenAI model IDs/pricing](https://developers.openai.com/api/docs/models), [Qoder non-interactive CLI](https://docs.qoder.com/en/cli/using-cli), [Qoder model selection](https://docs.qoder.com/en/cli/model), [Z.AI’s user-managed Claude Code configuration](https://docs.z.ai/devpack/tool/claude), and the [Artificial Analysis Data API](https://artificialanalysis.ai/data-api/docs).

Adapter/worktree/verifier design was also informed by the open-source [OpenAI Codex Claude plugin](https://github.com/openai/codex-plugin-cc), [Agent Orchestrator](https://github.com/AgentWrapper/agent-orchestrator), and [Agent-as-a-Router / ACRouter](https://github.com/LanceZPF/agent-as-a-router). These are references, not runtime dependencies.

## Open-source project

Save Money Model Router is developed in public under the MIT License.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before proposing code or workflow changes.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in issues, reviews, and discussions.
- Report vulnerabilities privately according to [SECURITY.md](SECURITY.md).
- Use [SUPPORT.md](SUPPORT.md) for usage and diagnostic guidance.
- See [CHANGELOG.md](CHANGELOG.md) for release history.

Contributions are welcome for new executor adapters, safer validation, schema evolution, routing evaluation, documentation, and compatibility fixtures. Provider credentials, private prompts/code, and production run artifacts must never be submitted.

## License

[MIT](LICENSE) © 2026 LIN.
