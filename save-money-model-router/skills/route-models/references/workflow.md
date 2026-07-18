# Workflow and State Machine

Use this protocol after `$route-models` triggers. Codex is the only planning controller; executor agents implement, test, or review bounded assignments.

## State machine

| State | Entry requirement | Allowed work | Exit |
| --- | --- | --- | --- |
| `assessed` | Request and repository inspected read-only | Score difficulty and discover constraints | A complete problem statement exists |
| `planned` | Assessment complete | Produce implementation, delegation, verification, integration, and rollback plans | Plan is decision-complete |
| `awaiting_approval` | Exact plan and routing section shown | Read-only clarification only | User explicitly approves the exact plan |
| `prepared` | Approval recorded and SHA-256 matches the exact plan | Create run/task artifacts, branches, and worktrees | DAG and contracts validate |
| `running` | Prepared tasks are runnable | Execute implementer/tester assignments | Required result artifacts exist |
| `verifying` | Implementation evidence is available | Run deterministic tests/checks and collect exit codes | Required checks pass or repair/block/fail is chosen |
| `reviewing` | Objective evidence package is complete | Run identity-blind independent reviews | Review gates pass or repair/block/fail is chosen |
| `repairing` | A bounded, actionable defect exists | Issue a new repair task contract | Return to `verifying`; maximum two cycles |
| `integrating` | Verification and review gates pass | Cherry-pick verified commits into the integration branch | Integration checks pass |
| `completed` | Integration and all quality gates pass | Record outcomes and report delivery | Terminal |
| `blocked` | Missing authority/input/access prevents safe progress | Preserve evidence and state the unblock condition | Resume incomplete tasks only after the condition changes; otherwise revise the plan |
| `failed` | Execution, verification, review, or integration failed | Preserve evidence and report failure | Resume incomplete retryable tasks; exhausted quality/plan failures need a revised plan |
| `cancelled` | User or controller cancels | Stop child processes; preserve evidence | Explicit resume may continue incomplete tasks |

Do not skip forward states. `blocked`, `failed`, and `cancelled` may be entered from any nonterminal execution state. Record every transition with timestamp, actor, reason, and prior state.

## Plan Mode and approval

Before approval:

1. Use only repository reads, search, static analysis, read-only `doctor`, `assess`, catalog/benchmark validation, or a user-configured Artificial Analysis cache sync.
2. Do not create runtime artifacts, branches, worktrees, commits, patches, or task documents. `benchmarks sync artificial-analysis` may update only the user-level benchmark cache.
3. Resolve discoverable facts from the environment. Put unresolved product choices and authorization boundaries in the plan.
4. Present one decision-complete plan and the exact `Model Routing` section required by `SKILL.md`.
5. Stop in `awaiting_approval` until the user explicitly approves that plan.

After approval, canonicalize the exact approved JSON plan by sorting object keys recursively while preserving array order, omit only hash fields, and compute lowercase SHA-256. `prepare` must receive the same hash and store the source plan, normalized runtime plan, and hash. Any material change to scope, public interface, data handling, permissions, acceptance criteria, required tests, executor roles, or integration strategy invalidates approval and requires a revised plan and new hash.

The approval is the only workflow gate. Do not seek routine confirmation between phases. Pause only when new authority, credentials, unsafe expansion, user-owned dirty changes, an unavailable mandatory reviewer, or an unplanned irreversible action is required.

## Preparation and DAG rules

- Give every task a stable ID, role, dependencies, allowed paths, read/write mode, executor route, timeout, and required artifacts.
- Validate that the task/test contracts conform to [delegation-contracts.md](delegation-contracts.md) and [schemas.md](schemas.md) before launch.
- Re-probe every selected executor during `prepare` and `resume`. A `probe` model/profile also needs model-access evidence from the approved `doctor` report; a `manual` route needs an explicit confirmation recorded in the approved plan.
- Run at most three read-only tasks concurrently.
- Run at most two write tasks concurrently, and only when their normalized allowed-path sets do not overlap. Treat ancestor/descendant paths, globs with a shared possible match, and unknown paths as overlapping; serialize them.
- A dependency may start only after every predecessor has passed its required gate.
- Retry a transient process-start failure once. Do not automatically retry permission, authentication, validation, or quality failures.

## Worktree and Git safety

- Create each write task in an isolated worktree from the recorded base commit. Use a dedicated task branch.
- Create `codex/orchestrator/<run-id>/integration` from the same base commit. Integrate only verified task commits, in dependency order.
- Never copy the user's uncommitted files into a worktree. If the approved plan depends on them, enter `blocked` and name the exact dependency.
- Do not modify, switch, merge into, reset, clean, or stash the user's current branch/worktree.
- Do not push, open a pull request, deploy, or merge the integration branch into the user's branch.
- Preserve task commits, patches, logs, session IDs, and worktrees after failure, timeout, cancellation, or conflict unless the user explicitly requests cleanup.

## Verification, review, repair, and integration

Verification uses exact commands and exit codes from the approved test plan. Review starts only after required objective checks finish. Apply [review-rubric.md](review-rubric.md); model confidence cannot override a failing check.

For a repair, issue a fresh bounded task contract that cites accepted findings and failed evidence, then verify and review again. After two repair cycles, enter `blocked` when user/external action could resolve the issue; otherwise enter `failed`.

During integration, cherry-pick or apply only verified commits/patches. If conflicts change behavior or require design judgment, do not improvise: enter `blocked` or return to approval for a material plan change. Re-run the integration-level checks before `completed`.

## Resume and cancellation

`cancel` sends a graceful termination first, then force-stops after the configured timeout. Record partial output without treating it as success. Explicit `resume` may reopen a `cancelled`, `failed`, or `blocked` run only when it has incomplete tasks, resetting those tasks to pending while preserving their session/worktree evidence; successful tasks are reused. A blocked integration check may be retried without rerunning tasks. `completed` never reopens, and a terminal quality/authority/plan block with no incomplete task requires a revised approved plan or the named external unblock. Every resume re-probes executors and verifies the immutable runtime-plan hash and retained worktrees/artifacts. A repair cycle reruns only implementation/repair plus affected test/review tasks; dependency commits already applied to the integration worktree are tracked to avoid duplicate integration.
