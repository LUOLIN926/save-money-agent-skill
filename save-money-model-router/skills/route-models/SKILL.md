---
description: Use during coding task planning, Plan Mode, implementation planning, cost-aware model selection, task-end usage accounting, or Claude Code model routing. Reads a manual model catalog, considers historical outcomes, adds a Model Routing section, and records post-task model usage, cache hit rate, cost, and human effectiveness score.
---

# Route Models

Use this skill before finalizing a coding plan when model choice, cost, speed, or multi-agent delegation matters.

## Required input

Read `${CLAUDE_SKILL_DIR}/references/model-catalog.json` first. Treat it as the structured source of truth for model names, prices, speed, capability scores, and availability.

If the JSON file is unavailable or unreadable, fall back to `${CLAUDE_SKILL_DIR}/references/model-catalog.md`, which is a readable mirror generated from the JSON.

If a project-local `.claude/model-routing-outcomes.md` exists, read it after the catalog. Use recent outcomes as tie breakers when models otherwise satisfy the task threshold. See `${CLAUDE_SKILL_DIR}/references/usage-log-template.md` for the expected log format.

If prices are `null`, `TODO`, blank, or stale-looking, do not invent exact costs. Use relative language such as cheap, balanced, premium, fast, or slower, based on the catalog rows and capability scores.

## Task scoring

Score each dimension as `0` low, `1` medium, or `2` high:

- `Ambiguity`: unclear requirements, product choices, or missing acceptance criteria.
- `Repo breadth`: number of packages, languages, services, or files likely touched.
- `Implementation risk`: behavior changes, migrations, concurrency, performance, auth, payments, or public API impact.
- `Test/debug burden`: unknown failing state, flaky tests, integration tests, or hard reproduction.
- `Security/data risk`: secrets, permissions, privacy, destructive operations, financial/legal/medical impact.
- `Context length`: large codebase, long logs, large diffs, or many references.

Also estimate cache posture:

- `Cold`: little reusable context is expected.
- `Warm`: some files, instructions, or dependency context may be reused.
- `Hot`: repeated work in the same repo/session where most prompt context is likely cached.

Classify the task:

- `Tiny`: total 0-2 and no high-risk dimension.
- `Standard`: total 3-5 and no high security/data risk.
- `Hard`: total 6-8, broad context, or meaningful debugging/architecture work.
- `Critical`: total 9+ or any high security/data risk, irreversible migration, auth/payment change, or high-stakes review.

## Model selection

Filter the catalog before choosing:

- Exclude rows whose availability is `disabled`.
- Treat rows whose availability is `manual` as planning-only unless the user explicitly says that model or provider route is configured for this Claude Code session.
- Exclude rows whose `Avoid for` clearly matches the task.
- Require enough context tier for the expected context length.
- Require capability scores that clear the task class:
  - `Tiny`: coding/reasoning/review scores of at least 2 where relevant.
  - `Standard`: coding and reasoning scores of at least 3.
  - `Hard`: coding and reasoning scores of at least 4; review at least 4 when review is needed.
  - `Critical`: use the strongest available model for the risky phase, or add a stronger review/escalation phase.

Choose the cheapest eligible model when numeric prices are available. If prices are not filled, choose the lowest-capability tier that still clears the threshold, using the catalog order and model notes as tie breakers.

When numeric prices are available, compare input cost using both uncached/cache-miss input price and cached/cache-hit input price from the catalog. Favor models with better cached-input economics for warm or hot tasks when the quality threshold is still met.

Use outcome history as a quality correction:

- Prefer a cheaper eligible model when similar recent tasks averaged effect score `4` or higher without escalation.
- Escalate one tier or add a stronger review when similar recent tasks averaged below `3`, required rework, or repeatedly hit escalation triggers.
- Do not let historical savings override the task class thresholds or safety guardrails.

Prefer one model for narrow work. Recommend multiple models only when phases have meaningfully different needs, such as cheap repo exploration, balanced implementation, and premium architecture or final review.

## Advisor agent

For broad, ambiguous, expensive, or high-risk plans, use the `model-routing-advisor` agent. Pass it:

- The user task.
- Relevant repo observations.
- The current model catalog rows.
- Any budget, latency, or quality preference the user stated.

The advisor is read-only and should return a recommendation, not implement code.

## Plan output

Add a `Model Routing` section to the plan. Include these labels exactly:

- `Task class`
- `Selected model(s)`
- `Why this is sufficient`
- `Agent/delegation plan`
- `Cost/latency posture`
- `Escalation triggers`

Keep the section concise. Mention exact prices only when cache-miss input, cache-hit input, and output prices are filled with numeric values in the catalog.

## Task-end accounting

At the end of each coding task, append or ask the user to append a row to project-local `.claude/model-routing-outcomes.md`. If the file does not exist, create it from `${CLAUDE_SKILL_DIR}/references/usage-log-template.md`.

Record:

- Date and task summary.
- Task class and selected model(s).
- Actual model(s) used.
- Cache-miss input tokens, cache-hit input tokens, output tokens, and cache hit rate.
- Estimated cost per model and total estimated cost.
- Whether escalation or rework happened.
- Human effectiveness score from `1` poor to `5` excellent.
- Short lesson for future routing.

Cache hit rate formula:

```text
cache_hit_rate = cache_hit_input_tokens / (cache_hit_input_tokens + cache_miss_input_tokens)
```

Estimated cost formula:

```text
input_cost = cache_miss_input_tokens / 1_000_000 * input_cache_miss_price
           + cache_hit_input_tokens / 1_000_000 * input_cache_hit_price
output_cost = output_tokens / 1_000_000 * output_price
total_cost = input_cost + output_cost
```

If token counts or numeric prices are unavailable, record `unknown` and keep the human score plus lesson. Ask the human for the effectiveness score before considering the task complete.

## Visual catalog editor

For manual model maintenance, use `${CLAUDE_SKILL_DIR}/../../assets/model-catalog-editor.html` from the plugin package. It edits `model-catalog.json`, generates the Markdown mirror, and builds task outcome log rows.

## Guardrails

- Do not claim Claude Code can switch to a model unless the catalog row names a Claude Code alias or full model ID that is actually usable in the current setup.
- External/provider-routed rows are planning-only unless the user has configured a router such as Claude Code Router.
- Do not let cost optimization skip tests, reviews, or safety checks required by the task.
- If all eligible models are disabled or underspecified, say so and recommend the minimum catalog update needed.
- Do not fabricate token usage, cache hit rate, cost, or human effectiveness score. Use observed usage data when available; otherwise write `unknown` and ask for the missing human score.
