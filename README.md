# Save Money Model Router

A Claude Code plugin that adds cost-aware model routing to coding plans.

It bundles:

- A planning skill: `/save-money-model-router:route-models`
- A read-only advisor agent: `model-routing-advisor`
- A manually maintained model catalog for price, speed, context, and capability notes

The plugin is designed for Plan Mode and implementation planning. It helps Claude Code decide when a cheap/fast model is enough, when a balanced model is safer, and when a high-capability model should be reserved for architecture, security-sensitive work, or final review.

## What It Does

When invoked during a coding task, the skill reads `skills/route-models/references/model-catalog.md`, scores the task, and adds a `Model Routing` section to the plan.

The routing section includes:

- `Task class`
- `Selected model(s)`
- `Why this is sufficient`
- `Agent/delegation plan`
- `Cost/latency posture`
- `Escalation triggers`

It supports both single-model and multi-model plans. For example, broad repo exploration can use a cheaper model first, implementation can use a balanced model, and risky review can escalate to a stronger model.

## Why This Exists

Coding agents often default to stronger models even when the task is small. This plugin makes model choice explicit and reviewable before work begins, so you can trade cost, latency, and quality intentionally.

The catalog is manual on purpose. Prices and provider availability change, so the plugin avoids live scraping and refuses to invent exact costs when prices are missing.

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

## Model Catalog

Edit:

```text
save-money-model-router/skills/route-models/references/model-catalog.md
```

Starter rows include `haiku`, `sonnet`, and `opus`, with prices left as `TODO`. Fill exact input/output prices manually when you want exact cost language.

Rows marked `manual` are planning-only unless your Claude Code setup can actually use the model, such as through a configured router.

## Claude Code Router

This plugin does not require Claude Code Router. It only produces routing decisions inside the plan.

If you later configure Claude Code Router, you can add provider-routed models to the catalog and mark them usable for your setup.

## License

MIT
