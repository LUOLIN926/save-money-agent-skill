# Delegation, Handoff, and Output Contracts

## Contents

- [Pre-delegation package](#pre-delegation-package)
- [Task brief](#task-briefmd)
- [Test plan](#test-planmd)
- [Structured task](#taskjson)
- [Agent output](#agent-output)
- [Reviewer handoff](#reviewer-handoff)

## Pre-delegation package

Before starting an implementer or tester, create all three files below in the task directory. They must agree with the approved plan and each other. Validate `task.json` before launch. A short prompt may point to these files but may not replace them.

Provide only task-relevant repository context. Include the base commit and approved plan hash. Do not include credentials, executor pricing, implementer identity in reviewer packages, or unrelated source.

## `task-brief.md`

Use these headings and make every item concrete:

```markdown
# Task <task-id>: <title>

## Objective
One observable outcome.

## Confirmed decisions
Approved product, architecture, data, compatibility, and rollout decisions. No open choices for the assignee.

## Context
Base commit, relevant behavior, entry points, constraints, prior evidence, and dependency outputs.

## Scope
Required behaviors and artifacts.

## Non-scope
Explicitly excluded behavior, cleanup, refactors, deployment, and external changes.

## Allowed paths
Exact files/directories/globs the task may write. State that all other repository paths are read-only.

## Interfaces and invariants
Public APIs, CLI flags, schemas, file formats, compatibility promises, error behavior, and invariants that must remain true.

## Dependencies
Task IDs, commits/artifacts consumed, tool/runtime requirements, and versions.

## Acceptance criteria
Binary, observable completion criteria mapped to the approved plan.

## Required tests
Exact commands delegated to this task; point to test-plan.md for scenarios and evidence.

## Permissions
Allowed filesystem, process, network, package, Git, and external-service actions. Deny everything not listed.

## Escalation conditions
When to stop: scope ambiguity, required out-of-path edit, dirty/base mismatch, missing dependency, unsafe action, credential request, unexpected public-interface/data change, or tests that contradict the plan.

## Required output
Exact result.json schema version and delivery-report.md requirements.
```

Never tell an assignee to “use best judgment” for a choice that changes scope, interfaces, security, data, or acceptance. Return such a choice to Codex.

## `test-plan.md`

Use these headings:

```markdown
# Test Plan for <task-id>

## Test environment
Working directory/worktree, runtime/tool versions, fixtures, deterministic setup, and allowed environment assumptions.

## Required commands
Ordered command list with unique check IDs, exact argument arrays or literal commands, timeout, expected exit code, and required output/artifact.

## Test levels and scenarios
Unit, integration, end-to-end, static, schema, security, performance, or manual checks required; map each acceptance criterion to at least one check.

## Boundary and failure cases
Invalid input, empty/min/max values, unavailable dependency, timeout/cancel/resume, concurrency/conflict, permission denial, malformed output, and rollback where relevant.

## Evidence rules
Capture command, working directory, start/end time, exit code/signal, stdout/stderr artifact paths, and produced files. Do not summarize a command that was not run.

## Non-falsification rules
Do not edit tests/snapshots/fixtures merely to make them pass unless the task explicitly requires that change. Do not omit failures, fabricate logs, replace required checks with weaker checks, or claim manual inspection as an automated pass.

## Pass criteria
All required check IDs pass and all expected artifacts validate. Mark unavailable checks as blocked, never passed.
```

Test commands execute without an implicit shell wherever possible. If a project command inherently requires a shell script already in the repository, record that script path and invoke it literally.

## `task.json`

Use the shape in [schemas.md](schemas.md). It is the machine-readable equivalent of the two Markdown files and adds:

- stable run/task IDs, role, mode, executor/model/profile, effort, timeout, and dependency IDs;
- base commit, worktree, branch, plan hash, allowed paths, permissions, and acceptance IDs;
- structured required checks and the required result schema;
- `additional_instructions` only for non-conflicting task-local detail.

If Markdown and JSON conflict, stop before launch. Correct both against the approved plan; do not choose one silently.

## Agent output

Every implementer/tester must produce `result.json` and `delivery-report.md`. A process response alone is not delivery.

### `result.json`

Use the shape in [schemas.md](schemas.md). It must include:

- final status, executor/model, session, changed paths, commit/patch/worktree state, blockers, and implementation summary;
- every controller-run required check with exact command, exit/expected exit code, pass flag, duration, and redacted stdout/stderr evidence;
- produced artifacts, blockers, warnings, accepted assumptions, and escalation reason;
- observed usage and duration only; unknown values are `null`, never estimated by the assignee.

Allowed final statuses are `succeeded`, `failed`, `blocked`, and `cancelled`. Timeout is recorded as execution evidence and a failed task result. `succeeded` requires a valid contract and every task-owned required check to pass.

### `delivery-report.md`

Use these headings:

```markdown
# Delivery Report for <task-id>

## Outcome
Status and concise implemented/tested result.

## Changes
Behavioral and interface changes with changed paths.

## Commits and patch
Base/final commit, commit hashes/messages, and patch artifact path when present.

## Verification
Every exact command, working directory, exit code, and evidence path; include failures and skipped/blocked checks.

## Risks and unresolved items
Known limitations, compatibility/security/data risks, warnings, and blockers.

## Usage and cost
Observed tokens/cache/credits/duration/cost by executor/model; use unknown when absent.

## Integration
Dependency order, cherry-pick/apply instructions, expected conflicts, and integration checks.

## Rollback
Exact commit reversal, patch removal, data rollback, or feature-disable procedure that is safe for this task.
```

## Reviewer handoff

Create a fresh review task using the same contract, but give the reviewer an identity-blind evidence package containing:

- approved objective, scope, invariants, acceptance criteria, and test plan;
- base and candidate diff/commits without author identity;
- objective check results and raw evidence paths;
- relevant code/context needed to validate behavior;
- the rubric and scorecard schema.

Exclude implementer name, executor/model/provider, price, latency, historical scores, private reasoning, and prior reviewer scores. A reviewer must produce both `review-scorecard.json` and `review-scorecard.md`; see [review-rubric.md](review-rubric.md).
