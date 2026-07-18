# Configuration and Artifact Shapes

## Contents

- [Catalog v2](#catalog-v2)
- [Run record](#run-record)
- [Task record](#task-record)
- [Result record](#result-record)
- [Review scorecard](#review-scorecard)
- [Outcome JSONL](#outcome-jsonl)
- [Validation invariants](#validation-invariants)

All JSON is UTF-8, uses ISO-8601 UTC timestamps, lowercase SHA-256 hex digests, and forward-slash repository-relative paths. Unknown measurements are `null`, not invented values.

## Catalog v2

`model-catalog.json` has this top-level shape:

```json
{
  "version": "2.1",
  "updated_at": "YYYY-MM-DD",
  "currency": "USD",
  "executors": [],
  "models": [],
  "routing_policy": {},
  "outcome_schema": {}
}
```

Executor rows contain:

```json
{
  "executor_key": "codex",
  "adapter": "codex",
  "command": "codex",
  "minimum_version": "0.144.0",
  "availability": "probe",
  "roles": ["planner", "implementer", "tester", "reviewer"],
  "capabilities": {
    "structured_output": true,
    "streaming_json": true,
    "resume": true,
    "cancel": true,
    "worktree": true,
    "model_selection": true,
    "reasoning_effort": true,
    "sandbox": true
  },
  "probe": {
    "version_args": ["--version"],
    "auth_strategy": "read-only-runtime-check",
    "model_discovery": "runtime-if-supported"
  },
  "defaults": {},
  "notes": ""
}
```

Catalog v2.1 optionally adds an exact external identity mapping:

```json
{
  "external_evidence": {
    "artificial_analysis": {
      "model_id": "stable-api-id",
      "slug": "audit-only-slug",
      "variant": null,
      "reasoning_effort": null,
      "identity_confirmed": true
    }
  }
}
```

`model_id` and `identity_confirmed: true` are mandatory when the mapping object exists. Name/slug similarity is never sufficient. Catalog `2.0` remains valid and behaves as before.

An Artificial Analysis snapshot has schema `1.0`, exact source/attribution metadata, `fetched_at`, requested endpoint tier, served subscription tier, parent Intelligence Index version, quota numbers, normalized allowlisted models/evaluations/pricing/performance, and a canonical SHA-256 `digest`. The snapshot is user-cache data and is never embedded in the catalog or global history.

Model/profile rows contain:

```json
{
  "model_key": "unique-key",
  "display_name": "Human name",
  "provider": "provider-key",
  "executor_key": "codex",
  "model": "runtime-model-id",
  "profile": null,
  "roles": ["implementer", "tester", "reviewer"],
  "minimum_executor_version": null,
  "availability": "probe",
  "availability_requirements": ["executor_installed", "authenticated", "model_access"],
  "pricing": {
    "input_cache_miss_per_1m": null,
    "input_cache_hit_per_1m": null,
    "output_per_1m": null
  },
  "speed_tier": "balanced",
  "context_tier": "large",
  "context_window_tokens": null,
  "scores": {
    "planning": 4,
    "coding": 4,
    "reasoning": 4,
    "testing": 4,
    "review": 4
  },
  "risk_policy": {
    "max_task_class": "Critical",
    "disallow": []
  },
  "strengths": "",
  "avoid_for": "",
  "notes": ""
}
```

Enum rules:

- executor `adapter`: `codex`, `claude-code`, `qoder`, `generic`
- `availability`: `enabled`, `probe`, `manual`, `disabled`; bundled volatile routes use `probe`, while `enabled` is intended for validated fixed/custom catalogs and test fixtures
- role: `planner`, `implementer`, `tester`, `reviewer`; only Codex models may declare `planner`
- `speed_tier`: `fast`, `balanced`, `slower`
- `context_tier`: `small`, `medium`, `large`, `very-large`
- task class: `Tiny`, `Standard`, `Hard`, `Critical`
- every capability score is an integer `1–5`

V1 migration is in-memory and non-destructive: retain unknown fields, map `claude_code_model` to `model`, infer `executor_key: "claude-code"`, default availability to its prior value, derive `planning = reasoning`, and derive `testing = round((coding + review) / 2)`. Do not rewrite the source unless the user explicitly runs a catalog export/sync command.

## Run record

Each run directory contains:

- `approved-plan.json`: the exact user-approved source plan.
- `approved-runtime-plan.json`: normalized tasks after role/route expansion, before worktree runtime fields.
- `plan.json`: immutable execution plan plus run ID and worktree metadata. Runtime-only fields are excluded from the immutable runtime hash.
- `state.json`: current state, state history, per-task attempts/sessions, repository base, and integration worktree metadata.
- `events.jsonl`: append-only redacted lifecycle events.
- `review-scorecard.json` and `.md`: aggregate review result.
- `integration-result.json`: isolated integration head and exact integration checks when writer commits exist.
- `outcome.jsonl`: project-local anonymous outcomes; the full task evidence remains in the run directory.

The state stores both `plan_hash` and `runtime_plan_hash`. Every `run`, `resume`, `status`, `cancel`, and `score` load rejects runtime-plan drift before acting. Project root, worktrees, commits, sessions, prompts, and patches are intentionally project-local evidence and must not be copied to global history.

## Task record

`.agent-routing/runs/<run-id>/tasks/<task-id>/task.json` follows `scripts/schemas/task.schema.json`:

```json
{
  "id": "task-id",
  "role": "implementation",
  "objective": "",
  "read_only": false,
  "depends_on": [],
  "allowed_paths": [],
  "acceptance_criteria": ["observable criterion"],
  "test_plan": {
    "commands": [{"id": "CHK-1", "argv": ["node", "--test"], "expected_exit_code": 0}],
    "levels": ["unit"],
    "scenarios": [],
    "evidence": []
  },
  "executor_key": "codex",
  "model_key": "catalog-model-key",
  "model": "runtime-model-id",
  "profile": null,
  "decisions": [],
  "context": "",
  "in_scope": [],
  "out_of_scope": [],
  "interface_constraints": [],
  "permissions": [],
  "escalation_conditions": [],
  "output_contract": {"schema": "result.schema.json", "required": true}
}
```

Roles are `planning`, `implementation`, `testing`, `review`, or `repair`. `allowed_paths` is nonempty for write tasks. A testing/review task must transitively depend on a writer whenever the run has writer tasks, ensuring it sees the candidate rather than the unchanged user branch.

## Result record

`.agent-routing/runs/<run-id>/tasks/<task-id>/result.json` follows `scripts/schemas/result.schema.json`. The controller enriches the agent object with observed execution/Git/test evidence:

```json
{
  "task_id": "task-id",
  "status": "succeeded",
  "executor": "codex",
  "model": "runtime-model-id",
  "session_id": null,
  "changes": [],
  "commit": null,
  "patch": null,
  "worktree_status": null,
  "changed_paths": [],
  "tests": [{"check_id": "CHK-1", "command": "node --test", "exit_code": 0, "expected_exit_code": 0, "passed": true, "duration_ms": 0, "stdout": "", "stderr": ""}],
  "blockers": [],
  "usage": null,
  "duration_ms": null
}
```

Result `status` is `succeeded`, `failed`, `blocked`, or `cancelled`. A zero process exit with an invalid result contract is a failure. The controller computes `changed_paths` from Git, rejects out-of-contract paths, replaces claimed test evidence with commands it actually runs, and does not treat `blocked`/`cancelled` as success.

## Review scorecard

Each review task writes `tasks/<task-id>/review-scorecard.json` and `.md`; the aggregate is at the run root:

```json
{
  "reviewer": {"provider": null, "model": null},
  "scores": {
    "correctness": 40,
    "test_evidence": 20,
    "security_risk": 15,
    "maintainability_scope": 15,
    "delivery_documentation": 10
  },
  "findings": [{"severity": "medium", "message": "", "file": null, "confidence": 0.8}],
  "confidence": 0.8,
  "verdict": "repair",
  "task_id": "review-task-id"
}
```

Dimension maxima are `40/20/15/15/10`. Confidence is `0–1`; finding severity is lowercase `critical`, `high`, `medium`, or `low`; verdict is `pass`, `repair`, `blocked`, or `failed`. The reviewer receives `evidence-package.md` without implementer/provider/model/cost/session/history identity. The controller overwrites reviewer route identity from the approved plan before aggregation, so a self-reported provider cannot satisfy cross-provider policy.

## Outcome JSONL

One JSON object per completed/failed/cancelled run. The project record may point to full local evidence. The global record is limited to:

```json
{
  "schema_version": "1.0",
  "completed_at": "timestamp",
  "features": {"languages": [], "task_type": "", "risk_tags": [], "test_types": [], "context_tier": "medium", "role": "implementer"},
  "route": {"executor_key": "", "model_key": "", "provider": ""},
  "task_class": "Standard",
  "quality_score": 0,
  "required_tests_passed": false,
  "repair_cycles": 0,
  "final_status": "completed",
  "usage": {"cache_miss_input_tokens": null, "cache_hit_input_tokens": null, "output_tokens": null, "credits": null, "estimated_cost": null, "currency": null, "duration_ms": null},
  "escalated": false,
  "human_effectiveness_score": null
}
```

Global history forbids repository paths/names, prompts, source/diffs, task summaries, artifact paths, usernames, hostnames, branch/commit/session IDs, URLs, headers, environment values, credentials, and secrets.

## Validation invariants

- IDs are unique within a run; references resolve; task dependencies are acyclic.
- Plan hash matches the normalized approved plan before any mutating state.
- State transitions follow [workflow.md](workflow.md); repair count is `0–2`.
- Paths normalize inside the intended project/worktree; no `..` escape or absolute allowed path in a task contract.
- Executor/model/profile combinations exist in the catalog and current `doctor` evidence marks them eligible.
- Commands are executable-plus-argument arrays internally; no implicit shell string.
- Required artifacts exist, JSON parses, enumerations/ranges validate, and timestamps are monotonic.
- Unknown usage is `null`; zero means an observed zero.
- Logs and global outcomes pass secret/identity redaction before persistence.
