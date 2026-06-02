# Model Catalog

Manual source of truth for cost-aware model routing. Keep exact prices current yourself; leave `TODO` when unsure. When prices are unknown, route by capability threshold, speed, context tier, and the row notes instead of inventing costs.

Keep rows sorted from the cheapest acceptable option to the most expensive option within a provider when that is known.

Scores use a 1-5 scale:

- `1`: weak fit
- `2`: simple work
- `3`: normal work
- `4`: strong work
- `5`: strongest/high-stakes work

Context tiers use `small`, `medium`, `large`, or `very-large`.

Availability values:

- `enabled`: usable now.
- `manual`: planning-only until the user confirms setup or router support.
- `disabled`: do not select.

| Model key | Provider | Claude Code model alias/full ID | Input price / 1M tokens | Output price / 1M tokens | Speed tier | Context tier | Coding score | Reasoning score | Review score | Strengths | Avoid for | Availability |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| haiku | anthropic | haiku | TODO | TODO | fast | medium | 2 | 2 | 2 | Cheap exploration, simple edits, grep summaries, low-risk mechanical checks | Architecture decisions, security-sensitive changes, subtle debugging, public API design | enabled |
| sonnet | anthropic | sonnet | TODO | TODO | balanced | large | 4 | 4 | 4 | Default implementation, normal feature planning, debugging, tests, refactors, code review | Very high-stakes security review or deep architecture disputes without escalation | enabled |
| opus | anthropic | opus | TODO | TODO | slower | large | 5 | 5 | 5 | Architecture, complex debugging, risky migrations, security-sensitive review, final quality pass | Routine edits, bulk exploration, or tasks where cheaper models clearly suffice | enabled |

## Optional external/provider-routed rows

External models can be added here, but mark them `manual` unless Claude Code can use the listed model directly or the user has configured a router such as Claude Code Router.

| Model key | Provider | Claude Code model alias/full ID | Input price / 1M tokens | Output price / 1M tokens | Speed tier | Context tier | Coding score | Reasoning score | Review score | Strengths | Avoid for | Availability |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| example-external-coder | external-provider | provider,model-name | TODO | TODO | balanced | large | 4 | 3 | 3 | Placeholder for a router-backed coding model | Direct Claude Code use without router setup | manual |
