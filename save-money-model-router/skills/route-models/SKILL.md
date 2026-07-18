---
name: route-models
description: Codex-first planning and execution orchestration for coding tasks that need difficulty assessment, cost-aware model or agent selection, optional Artificial Analysis capability evidence, Plan Mode planning, delegated implementation or testing, isolated Git worktrees, automated verification, independent cross-model review, quality scoring, repair cycles, integration, and experience-based future routing. Use when a user asks to plan or execute non-trivial repository work, compare model fitness for a specific capability, choose among Codex, Claude Code, Qoder, or another CLI agent, reduce model cost without lowering quality, coordinate multiple implementation/test/review agents, produce detailed delegation and delivery documents, validate an agent's work, or record task outcomes for later model selection. Also use for the legacy Claude Code command `/save-money-model-router:route-models`.
---

# Route Models

Act as the Codex planning controller. Keep planning authority in Codex; use downstream agents only as implementers, testers, or reviewers.

## Load only what is needed

Read the structured catalog first: [references/model-catalog.json](references/model-catalog.json). Use [references/model-catalog.md](references/model-catalog.md) only as its readable mirror.

Load the applicable protocol before each phase:

- Lifecycle, approval, recovery, and worktree rules: [references/workflow.md](references/workflow.md)
- Difficulty, routing, cost, and outcome-history algorithm: [references/routing-history.md](references/routing-history.md)
- Artificial Analysis sync, exact identity mapping, capability fit, attribution, and fallback: [references/external-benchmarks.md](references/external-benchmarks.md)
- Codex, Claude Code, Qoder, and Generic adapters: [references/executors.md](references/executors.md)
- Mandatory task, test, delivery, and result contracts: [references/delegation-contracts.md](references/delegation-contracts.md)
- Independent review, scoring, repair, and completion gates: [references/review-rubric.md](references/review-rubric.md)
- Catalog, run, task, result, and scorecard artifact shapes: [references/schemas.md](references/schemas.md)
- Legacy Markdown history import/export: [references/usage-log-template.md](references/usage-log-template.md)

## Operate the lifecycle

Use this state flow:

`assessed → planned → awaiting_approval → prepared → running → verifying → reviewing → repairing → integrating → completed`

`repairing` returns to `verifying`; allow at most two repair cycles. Enter `blocked`, `failed`, or `cancelled` as defined in the workflow reference.

### Before approval

While Plan Mode is active:

1. Explore the repository and environment with read-only actions.
2. Run only read-only commands such as `doctor`, `assess`, and `catalog validate`.
3. Score all eight difficulty dimensions, probe executor/model eligibility, load a usable external benchmark snapshot when available, and choose the cheapest route that clears every capability and safety threshold.
4. Produce a decision-complete implementation and test plan plus the exact routing section below.
5. Stop at `awaiting_approval`. Do not create `.agent-routing/`, worktrees, branches, task files, or any implementation change.

Treat the user's explicit approval of that plan as the single execution gate. Hash the exact approved plan. A material scope, interface, safety, or test change invalidates the hash and returns the run to `awaiting_approval`.

### After approval

1. Run `prepare` with the approved plan hash.
2. Before every delegation, create `task-brief.md`, `test-plan.md`, and `task.json` that satisfy the delegation contract. Do not delegate from a short chat prompt alone.
3. Run implementation only in isolated task worktrees. Serialize writers whose allowed paths overlap. Never copy uncommitted user changes implicitly.
4. Require `result.json` and `delivery-report.md` from every implementer/tester, then run objective checks.
5. Give reviewers identity-blind evidence packages. Require the configured independent reviewer count and `review-scorecard.md` plus `review-scorecard.json`.
6. Repair at most twice. Integrate only verified commits into `codex/orchestrator/<run-id>/integration`.
7. Complete only when all tests pass, no High/Critical finding remains, and quality is at least 80/100. Record project evidence and the optional anonymized global outcome.

Do not merge into the user's branch, push, open a pull request, deploy, install missing executors, modify provider credentials, or write API keys.

## Use the router CLI

Run `node <skill-dir>/scripts/router.mjs <command> --help` for authoritative arguments. The public commands are:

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

`doctor`, `assess`, `status`, `history summarize`, `catalog validate`, `benchmarks status`, and `benchmarks validate` are read-only. `benchmarks sync` writes only the user benchmark cache. Other mutating commands require an approved prepared run where applicable. Do not infer executor availability from catalog examples; `doctor` must confirm installation, authentication, minimum version, and model access.

Normal `doctor` does not call paid models. Use paid access probing only when the user explicitly authorizes it and both `SAVE_MONEY_ROUTER_ENABLE_PAID_SMOKE=1` and `--paid-smoke <model-key>` are present. `assess` may consume that result through `--doctor-report`; the report catalog hash and eligible model statuses become part of the approved plan. `run` automatically proceeds through scoring, bounded repair, isolated integration, and integration checks unless it reaches a terminal failure/block/cancellation.

## Emit the routing decision

Include this section in every plan and keep these labels exact:

```markdown
## Model Routing

- `Task class`: ...
- `Selected model(s)`: ...
- `Why this is sufficient`: ...
- `Agent/delegation plan`: ...
- `Cost/latency posture`: ...
- `Escalation triggers`: ...
```

State probe/manual/unavailable limitations. Mention exact cost only when the catalog has numeric cache-miss input, cache-hit input, and output prices. Never fabricate availability, usage, cost, tests, review independence, or human scores.

When a benchmark snapshot is available or relevant, also emit the exact `External Capability Evidence` block from [references/external-benchmarks.md](references/external-benchmarks.md). Treat missing external data as unknown without weakening or blocking normal local policy.

## Enforce controller boundaries

- Codex owns requirements, planning, decomposition, routing, acceptance criteria, integration decisions, and final user reporting.
- Downstream agents receive bounded roles, paths, permissions, tests, and schemas; they do not silently expand scope or replace the approved plan.
- Tiny/Standard tasks require one reviewer independent of the implementer. Hard/Critical tasks require two, with at least one different provider; use the documented ordinary-task downgrade only when allowed and disclose it.
- Objective test evidence overrides model opinions. History may improve selection but never lower safety, testing, or review thresholds.
- Preserve logs, patches, session IDs, and worktrees on cancellation, timeout, or failure unless the user explicitly requests cleanup.
