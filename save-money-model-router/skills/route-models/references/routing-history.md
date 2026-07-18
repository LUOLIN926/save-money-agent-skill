# Task Scoring, Routing, and History

## Contents

- [Difficulty](#difficulty)
- [Eligibility and role thresholds](#eligibility-and-role-thresholds)
- [Planner and reviewer policy](#planner-and-reviewer-policy)
- [Cost-aware selection](#cost-aware-selection)
- [External capability evidence](#external-capability-evidence)
- [History algorithm](#history-algorithm)

## Difficulty

Score each dimension from `0` (none/simple) to `3` (dominant/uncertain/high-risk):

| Dimension | 0 | 1 | 2 | 3 |
| --- | --- | --- | --- | --- |
| Ambiguity | Fully specified | Small local choice | Material choices remain | Goal/acceptance is substantially unclear |
| Repository breadth | One local area | Few related files | Multiple modules/languages | Cross-service or unfamiliar broad system |
| Implementation risk | Mechanical/no behavior change | Local reversible behavior | Public behavior/migration/concurrency | Irreversible or system-critical change |
| Test/debug burden | Existing fast check | Straightforward unit coverage | Integration/flaky/hard reproduction | Novel harness, nondeterminism, or weak observability |
| Security/data risk | None | Low-sensitivity validation | Auth/privacy/permission concern | High-impact security, payment, secrets, or sensitive data |
| Context size | Small | Moderate | Large repo/diff/log set | Very large or long-horizon context |
| Task dependencies | Independent | One clear dependency | Several ordered dependencies | Complex DAG or cross-team dependency |
| External environment | None | Stable local tool | Remote service/config dependency | Unverified account, production-like, or volatile external state |

Sum all eight scores:

- `Tiny`: `0–5`
- `Standard`: `6–10`
- `Hard`: `11–16`
- `Critical`: `17–24`

Force `Critical` regardless of total when irreversible change, security, authentication, payment, secrets, privacy/sensitive data, or destructive data handling scores `3`. Record both the numeric score and force reason.

## Eligibility and role thresholds

Filter before optimizing:

1. Executor is installed and authenticated according to `doctor`.
2. Executor and model meet minimum versions, and runtime probing confirms model/profile access.
3. Catalog availability is not `disabled`; `manual` has explicit user-side confirmation.
4. Model declares the requested role and adequate context.
5. `risk_policy.max_task_class` and `disallow` do not reject the task.
6. Role capability clears the class threshold below.

Capability scores are `1–5`. Apply the relevant role score plus reasoning:

| Class | Planner | Implementer | Tester | Reviewer |
| --- | ---: | ---: | ---: | ---: |
| Tiny | planning 2, reasoning 2 | coding 2, reasoning 2 | testing 2 | review 2 |
| Standard | planning 3, reasoning 3 | coding 3, reasoning 3 | testing 3 | review 3, reasoning 3 |
| Hard | planning 4, reasoning 4 | coding 4, reasoning 4 | testing 4 | review 4, reasoning 4 |
| Critical | strongest eligible Codex, normally 5/5 | 5 for the risky role or 4 plus stronger verification | 5 for the risky checks or 4 plus independent evidence | 5 preferred; never below 4 |

No cost or history rule may waive these filters.

## Planner and reviewer policy

Codex is always the planning controller. Tiny/Standard use the lowest-cost eligible Codex route. Hard uses high/xhigh reasoning on a high-capability Codex model. Critical prefers GPT-5.6 Sol xhigh/max when `doctor` confirms access, otherwise the strongest eligible Codex equivalent; if none clears policy, block rather than silently delegate planning.

Reviewer requirements:

- Tiny/Standard: one reviewer independent from the implementer.
- Standard: one reviewer independent from the implementer.
- Hard/Critical: two reviewers; at least one must use a different provider from the implementer.
- Only Tiny/Standard may downgrade to the same provider with a different model when no different-provider route is available. Mark `independence_downgrade: true` and explain it. Never use that downgrade for Hard/Critical.

An agent that implemented or repaired a task cannot review that same evidence. A tester may review only if it did not author the implementation and the required independence still holds.

Assessment output records `routes.review.required_reviewers`, `selected_reviewers`, `independence_downgrade`, and `blocked_reason`. Reviewer candidates exclude the selected implementer model. Prefer different-provider candidates before cost ordering; if Hard/Critical cannot allocate two distinct reviewer routes with at least one different provider, leave the review route unselected and block planning.

## Cost-aware selection

Among eligible routes, choose the cheapest route expected to satisfy the quality gate:

1. If all three numeric prices exist, estimate cost from expected cache-miss input, cache-hit input, and output tokens. Use measured cache posture from similar runs when available.
2. If any required price is missing, do not invent a number. Compare known credit/tier notes, then prefer the lowest capability tier that still clears thresholds and follow catalog order as the final tie-breaker.
3. Prefer lower latency only after quality and cost comparisons tie.
4. Use one agent for narrow work. Add agents only for distinct implementation/test roles, parallel non-overlapping work, or required independent review.

Cost formulas:

```text
cache_hit_rate = hit_input / (hit_input + miss_input)
input_cost = miss_input / 1_000_000 * miss_price
           + hit_input / 1_000_000 * hit_price
output_cost = output_tokens / 1_000_000 * output_price
total_cost = input_cost + output_cost
```

Use `unknown` when any input is unobserved.

## External capability evidence

Apply [external-benchmarks.md](external-benchmarks.md) after local eligibility and before cost ordering. Default role profiles are:

| Role | Capability weights |
| --- | --- |
| Planning | Intelligence `0.50`, Agentic `0.30`, Coding `0.20` |
| Implementation/repair | Coding `0.50`, Agentic `0.35`, Intelligence `0.15` |
| Testing | Agentic `0.40`, Coding `0.35`, Intelligence `0.25` |
| Review | Intelligence `0.40`, Coding `0.35`, Agentic `0.25` |

Codex may replace a profile with supported Pro-only aspects when the plan records unique aspects, positive weights totaling `1`, and a rationale for every entry. Convert values to percentiles within the exact snapshot. Require the highest-weight aspect and at least `0.50` available weight; otherwise mark fit `unknown`.

Fit targets are Tiny `0.25`, Standard `0.40`, Hard `0.60`, and Critical `0.75`. Prefer `meets` over `below` only when both candidates have comparable evidence from the same snapshot and parent Intelligence Index version. Missing evidence does not penalize a route. External evidence never changes executor/model availability, safety policy, required tests, reviewer independence, history exclusions, or observed executor cost.

## History algorithm

Project runs keep full evidence under `.agent-routing/runs/<run-id>/`. The optional user-global file `~/.codex/model-routing/outcomes.jsonl` contains anonymous aggregates only; never copy prompts, code, diffs, repository paths, usernames, hostnames, URLs with tokens, headers, environment values, or secrets.

Represent similarity with these normalized features:

- language set: weight `0.20`, Jaccard similarity
- task type: weight `0.20`, exact match
- risk-tag set: weight `0.20`, Jaccard similarity
- test-type set: weight `0.15`, Jaccard similarity
- context tier: weight `0.10`, `1 - ordinal_distance/3`
- role: weight `0.15`, exact match

Treat two empty sets as similarity `1`; one empty and one nonempty as `0`. A prior run is similar when weighted similarity is at least `0.60`. Require at least three similar real samples for the same executor/model/role before history affects routing.

Apply time decay `weight = 0.5^(age_days/90)`. Define a run's success value as `clamp(quality_score/100 - 0.05*repair_cycles - 0.10*failed_or_blocked, 0, 1)`. Add five virtual prior samples, each with value `0.80` and weight `1`. Compute:

```text
posterior = (5 * 0.80 + sum(decay_weight * success))
            / (5 + sum(decay_weight))
```

- `posterior >= 0.80`: keep the route eligible and use cost/latency ordering.
- `0.70 <= posterior < 0.80`: keep it only with a stronger independent review or verification step.
- `posterior < 0.70`: exclude it for that class/role when another eligible route exists; otherwise block or explicitly escalate.

Store cost and latency separately from quality. Human `1–5` effectiveness is optional metadata and never a completion gate. History may raise capability/review requirements but never lower catalog safety, test, approval, or reviewer-independence thresholds.
