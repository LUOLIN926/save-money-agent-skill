# Save Money Model Router

[中文说明](README.zh-CN.md)

A Claude Code plugin that adds cost-aware model routing to coding plans.

It bundles:

- A planning skill: `/save-money-model-router:route-models`
- A read-only advisor agent: `model-routing-advisor`
- A visual static editor for model prices, cache economics, capability scores, and outcome rows
- A JSON model catalog for cache-aware price, speed, context, and capability notes
- A project-local outcome log template for model usage, cache hit rate, cost, and human effectiveness scores

The plugin is designed for Plan Mode and implementation planning. It helps Claude Code decide when a cheap/fast model is enough, when a balanced model is safer, and when a high-capability model should be reserved for architecture, security-sensitive work, or final review.

## What It Does

When invoked during a coding task, the skill reads `skills/route-models/references/model-catalog.json`, scores the task, and adds a `Model Routing` section to the plan. The Markdown catalog is a readable mirror and fallback.

The routing section includes:

- `Task class`
- `Selected model(s)`
- `Why this is sufficient`
- `Agent/delegation plan`
- `Cost/latency posture`
- `Escalation triggers`

It supports both single-model and multi-model plans. For example, broad repo exploration can use a cheaper model first, implementation can use a balanced model, and risky review can escalate to a stronger model.

At the end of each task, the skill asks for or records:

- Actual model(s) used
- Cache-miss input tokens and cache-hit input tokens
- Cache hit rate
- Output tokens
- Estimated cost
- Escalation or rework
- Human effectiveness score from 1 to 5
- A short lesson for future routing

## Why This Exists

Coding agents often default to stronger models even when the task is small. This plugin makes model choice explicit and reviewable before work begins, so you can trade cost, latency, and quality intentionally.

The catalog is manual on purpose. Prices and provider availability change, so the plugin avoids live scraping and refuses to invent exact costs when prices are missing.

The outcome log closes the loop. If a cheaper model consistently scores well on similar tasks, future plans can keep using it. If it causes rework or low human scores, future plans can escalate sooner.

## Install and Test Locally

From this repository:

```bash
claude --plugin-dir ./save-money-model-router
```

Then invoke:

```text
/save-money-model-router:route-models
```

Validate the plugin:

```bash
claude plugin validate ./save-money-model-router --strict
```

## Visual Editor

Open this file in a browser:

```text
save-money-model-router/assets/model-catalog-editor.html
```

The editor supports:

- Adding, editing, and deleting model rows
- Filling cache-miss input price, cache-hit input price, and output price
- Editing speed, context, capability scores, strengths, avoid-for notes, and availability
- Importing and exporting `model-catalog.json`
- Saving directly when the browser supports the File System Access API, otherwise downloading JSON
- Generating the Markdown mirror for `model-catalog.md`
- Building task outcome rows for `.claude/model-routing-outcomes.md`

## Model Catalog

Structured source of truth:

```text
save-money-model-router/skills/route-models/references/model-catalog.json
```

Readable mirror:

```text
save-money-model-router/skills/route-models/references/model-catalog.md
```

Starter rows include `haiku`, `sonnet`, and `opus`, with prices left as `null` in JSON and `TODO` in Markdown. Fill exact cache-miss input, cache-hit input, and output prices when you want exact cost language.

Rows marked `manual` are planning-only unless your Claude Code setup can actually use the model, such as through a configured router.

## Outcome Log

For continuous improvement, keep a project-local log at:

```text
.claude/model-routing-outcomes.md
```

Use the template in:

```text
save-money-model-router/skills/route-models/references/usage-log-template.md
```

The skill uses recent similar outcomes as tie breakers when planning future tasks.

## Claude Code Router

This plugin does not require Claude Code Router. It only produces routing decisions inside the plan.

If you later configure Claude Code Router, you can add provider-routed models to the catalog and mark them usable for your setup.

## License

MIT
