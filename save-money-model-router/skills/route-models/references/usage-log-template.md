# Legacy Model Routing Outcomes

This Markdown table is a human-readable export and legacy import format. The authoritative records are:

```text
.agent-routing/runs/<run-id>/outcome.jsonl
~/.codex/model-routing/outcomes.jsonl
```

The second file is optional and anonymous. Use `router.mjs history import-md` to migrate old rows; use the supported history export/summarize flow for readable reporting. Do not treat this Markdown file as routing truth after migration.

Legacy recommended path:

```text
.claude/model-routing-outcomes.md
```

Use `unknown` for unobserved token, cache, or price data. Human effectiveness score is optional and must not delay completion.

Effect score, when supplied:

- `1`: poor; wrong direction or heavy rework
- `2`: weak; useful fragments but significant correction needed
- `3`: acceptable; completed with normal review or small fixes
- `4`: good; completed cleanly with minor edits
- `5`: excellent; fast, accurate, and confidently usable

```text
cache_hit_rate = cache_hit_input_tokens / (cache_hit_input_tokens + cache_miss_input_tokens)

input_cost = cache_miss_input_tokens / 1_000_000 * input_cache_miss_price
           + cache_hit_input_tokens / 1_000_000 * input_cache_hit_price
output_cost = output_tokens / 1_000_000 * output_price
total_cost = input_cost + output_cost
```

## Outcome Log

| Date | Task summary | Task class | Planned model(s) | Actual model(s) | Cache miss input tokens | Cache hit input tokens | Cache hit rate | Output tokens | Estimated cost | Escalated/reworked? | Effect score (optional) | Lesson for future routing |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| YYYY-MM-DD | Example tiny typo fix | Tiny | lowest eligible route | observed route | unknown | unknown | unknown | unknown | unknown | no | unknown | A bounded task completed without escalation. |

During import, parse only documented columns, convert `unknown` to `null`, preserve the original row as a project-local migration artifact, and redact task summaries from the optional global aggregate. A legacy score may inform history only after conversion to the JSONL outcome schema and never lowers safety gates.
