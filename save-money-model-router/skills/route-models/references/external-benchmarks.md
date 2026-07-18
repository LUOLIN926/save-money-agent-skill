# External Capability Evidence

Use Artificial Analysis only as independent advisory evidence. Local executor/model eligibility, security policy, tests, reviewer independence, and observed history remain authoritative.

## Sync and cache

Use the documented Data API; never scrape leaderboard HTML for automated routing.

```bash
ARTIFICIAL_ANALYSIS_API_KEY=... node scripts/router.mjs benchmarks sync artificial-analysis
ARTIFICIAL_ANALYSIS_API_KEY=... node scripts/router.mjs benchmarks sync artificial-analysis --tier pro
node scripts/router.mjs benchmarks status artificial-analysis
node scripts/router.mjs benchmarks validate /path/to/artificial-analysis.json
```

- Read the key only from `ARTIFICIAL_ANALYSIS_API_KEY`. Never accept it as an argument, write it, log it, or expose it in the editor.
- Default to `/api/v2/language/models/free`; use the Pro endpoint only when explicitly requested.
- Cache at `~/.codex/model-routing/benchmarks/artificial-analysis.json` with mode `0600`.
- Treat a cache as fresh for 7 days, stale-but-usable with disclosure through 30 days, and unusable afterward.
- Retry one network/5xx failure. Do not retry `401`, `403`, or `429`; preserve and use an eligible old cache when available.
- Store only normalized routing fields, quota numbers, source metadata, requested endpoint tier, served subscription tier, parent Intelligence Index version, and a SHA-256 digest. Do not store response bodies, raw headers, or credentials.

Artificial Analysis requires attribution. Include `Data source: Artificial Analysis` and `https://artificialanalysis.ai/` in displayed or shared evidence.

## Exact model mapping

Map a catalog route only when its actual model and behavior-changing variant are known:

```json
{
  "external_evidence": {
    "artificial_analysis": {
      "model_id": "stable-api-id",
      "slug": "readable-slug",
      "variant": "optional-variant",
      "reasoning_effort": "optional-effort",
      "identity_confirmed": true
    }
  }
}
```

Use `model_id` as the identity. Treat slug/name as audit metadata only. Do not fuzzy-match names. Leave Claude aliases, Qoder auto/tier routes, and dynamic Generic profiles unmapped until runtime exposes the exact underlying model and effort.

## Capability aspects

Supported aspect keys and API fields:

| Aspect | Artificial Analysis field |
| --- | --- |
| `intelligence` | `artificial_analysis_intelligence_index` |
| `coding` | `artificial_analysis_coding_index` |
| `agentic` | `artificial_analysis_agentic_index` |
| `terminal_use` | `terminalbench_v2_1` |
| `scientific_coding` | `scicode` |
| `long_context_reasoning` | `aa_lcr` |
| `instruction_following` | `ifbench` |
| `knowledge_reliability` | `aa_omniscience_non_hallucination_rate` |

Every role profile contains unique aspects with positive weights summing to `1` and a nonempty rationale. Use the defaults in [routing-history.md](routing-history.md), or let Codex replace them when the task clearly requires a more specific Pro-only aspect.

Do not treat the language-model Coding Index as the Coding Agent Index. The latter evaluates complete agent variants and settings. Until Artificial Analysis publishes a documented structured endpoint, cite its human-readable result only in the plan and exclude it from automatic ranking.

## Fit and ranking

1. Apply all local eligibility and safety filters first.
2. Convert each available aspect into a percentile within one snapshot.
3. Return `unknown` when the highest-weight aspect is absent or available weight is below `0.50`.
4. Normalize the weighted fit over available weight and compare it with Tiny `0.25`, Standard `0.40`, Hard `0.60`, or Critical `0.75`.
5. Prefer `meets` over `below` only when both candidates use the same snapshot/version and both have comparable evidence.
6. If either candidate is `unknown`, retain normal history, cost, and latency ordering without penalty.

Never use external pricing as CLI subscription/credit cost. Keep it visible only as source evidence.

## Approval and reporting

Embed the snapshot digest, fetch time, tier, parent index version, role profiles, mappings, percentiles, missing fields, and ranking impact in the approved plan. Do not refresh after approval.

Add this block to every plan that uses or considers external evidence:

```markdown
## External Capability Evidence

- `Source`: Artificial Analysis / unavailable
- `Snapshot`: fetched time, tier, index version, digest, freshness
- `Capability profile`: role-specific aspects, weights, and rationale
- `Model fit`: exact mappings, percentiles, missing fields, and meets/below/unknown
- `Routing impact`: changed selection, preserved normal ordering, or unavailable
- `Attribution`: Data source: Artificial Analysis — https://artificialanalysis.ai/
```
