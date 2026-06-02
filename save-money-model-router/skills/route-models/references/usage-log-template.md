# Model Routing Outcomes

Project-local history for improving model routing over time.

Recommended path:

```text
.claude/model-routing-outcomes.md
```

Append one row at the end of every coding task. Use `unknown` when exact token usage, cache stats, or prices are not available. Always ask the human for `Effect score`.

Effect score:

- `1`: poor; wrong direction or heavy rework
- `2`: weak; useful fragments but significant correction needed
- `3`: acceptable; completed with normal review or small fixes
- `4`: good; completed cleanly with minor edits
- `5`: excellent; fast, accurate, and confidently usable

Cache hit rate:

```text
cache_hit_rate = cache_hit_input_tokens / (cache_hit_input_tokens + cache_miss_input_tokens)
```

Estimated cost:

```text
input_cost = cache_miss_input_tokens / 1_000_000 * input_cache_miss_price
           + cache_hit_input_tokens / 1_000_000 * input_cache_hit_price
output_cost = output_tokens / 1_000_000 * output_price
total_cost = input_cost + output_cost
```

## Outcome Log

| Date | Task summary | Task class | Planned model(s) | Actual model(s) | Cache miss input tokens | Cache hit input tokens | Cache hit rate | Output tokens | Estimated cost | Escalated/reworked? | Effect score | Lesson for future routing |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| YYYY-MM-DD | Example tiny typo fix | Tiny | haiku | haiku | unknown | unknown | unknown | unknown | unknown | no | 4 | Haiku is enough for single-file documentation edits. |

## Reading the Log

Use recent similar tasks as tie breakers:

- Average effect score `4` or higher with no rework: the selected tier is likely safe for similar tasks.
- Average effect score below `3`: escalate one tier or add a stronger review for similar tasks.
- High cache hit rate on repeated repo work: cached-input pricing matters more; prefer models with favorable cache-hit economics when capability is sufficient.
- Low cache hit rate on new or one-off work: uncached input price matters more.
