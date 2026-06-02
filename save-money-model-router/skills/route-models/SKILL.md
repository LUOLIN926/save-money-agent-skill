---
description: Use during coding task planning, Plan Mode, implementation planning, cost-aware model selection, or Claude Code model routing. Reads a manual model catalog and adds a Model Routing section with selected model(s), rationale, delegation, and escalation triggers.
---

# Route Models

Use this skill before finalizing a coding plan when model choice, cost, speed, or multi-agent delegation matters.

## Required input

Read `${CLAUDE_SKILL_DIR}/references/model-catalog.md` first. Treat it as the manual source of truth for model names, prices, speed, capability scores, and availability.

If prices are `TODO`, blank, or stale-looking, do not invent exact costs. Use relative language such as cheap, balanced, premium, fast, or slower, based on the catalog rows and capability scores.

## Task scoring

Score each dimension as `0` low, `1` medium, or `2` high:

- `Ambiguity`: unclear requirements, product choices, or missing acceptance criteria.
- `Repo breadth`: number of packages, languages, services, or files likely touched.
- `Implementation risk`: behavior changes, migrations, concurrency, performance, auth, payments, or public API impact.
- `Test/debug burden`: unknown failing state, flaky tests, integration tests, or hard reproduction.
- `Security/data risk`: secrets, permissions, privacy, destructive operations, financial/legal/medical impact.
- `Context length`: large codebase, long logs, large diffs, or many references.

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

Keep the section concise. Mention exact prices only when both input and output prices are filled with numeric values in the catalog.

## Guardrails

- Do not claim Claude Code can switch to a model unless the catalog row names a Claude Code alias or full model ID that is actually usable in the current setup.
- External/provider-routed rows are planning-only unless the user has configured a router such as Claude Code Router.
- Do not let cost optimization skip tests, reviews, or safety checks required by the task.
- If all eligible models are disabled or underspecified, say so and recommend the minimum catalog update needed.
