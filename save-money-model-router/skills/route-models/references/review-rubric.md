# Review Rubric and Quality Gates

## Review independence

An independent reviewer did not implement or repair the candidate and cannot see implementer identity, model/provider, cost, latency, history, or another reviewer's score before submitting its own scorecard.

- Tiny/Standard: one independent reviewer.
- Hard/Critical: two independent reviewers, at least one from a provider different from the implementer.
- Same-provider/different-model fallback is allowed only for Tiny/Standard when no different-provider reviewer is available. Record `independence_downgrade: true` and the reason.
- Missing required different-provider review for Hard/Critical enters `blocked`; it is not waived by a high score.

## Findings

Every finding includes a stable ID, severity, title, claim, file/evidence location, affected acceptance criterion, reproduction or reasoning, confidence, and recommended disposition.

Severity:

- `Critical`: exploitable/high-impact security or data loss, irreversible corruption, or core objective fundamentally unmet.
- `High`: material correctness, security, compatibility, or test-integrity defect likely to affect users.
- `Medium`: real bounded defect or maintainability risk that should be fixed but does not independently invalidate safe use.
- `Low`: minor localized issue with limited impact.

Codex validates evidence and records each finding as `accepted`, `rejected`, or `duplicate`, with a reason. Unsupported style preference is not a finding. Any accepted High/Critical finding blocks completion.

## Weighted score

Each reviewer awards integer points up to each maximum:

| Dimension | Points | Review question |
| --- | ---: | --- |
| Correctness | 40 | Does the implementation satisfy every objective, interface, invariant, and edge case? |
| Test evidence | 20 | Are required checks adequate, actually run, passing, and traceable to raw evidence? |
| Safety and risk | 15 | Are security, privacy, data, permission, migration, failure, and rollback risks controlled? |
| Maintainability and scope | 15 | Is the change clear, compatible, bounded, and free of unjustified refactoring? |
| Delivery contract | 10 | Are task/result/delivery artifacts valid, complete, reproducible, and honest about unknowns? |

A reviewer total is the sum of the five dimensions. With multiple reviewers, aggregate each dimension using the lowest submitted score after Codex rejects unsupported findings; the final score is the sum of those conservative dimension values. Record individual and aggregate values without model identity in the project scorecard.

Objective evidence takes precedence:

- Any failed, skipped, falsified, or unavailable required check makes the quality gate fail regardless of score.
- Missing/invalid required artifacts makes the delivery-contract gate fail.
- A model claim cannot turn a nonzero exit code into a pass.
- When reviewers disagree about observable behavior, run the smallest deterministic check that resolves it. If no safe check can resolve a material disagreement, block.

## Verdicts and repair

Reviewer verdicts are:

- `pass`: score is at least 80, all known gates pass, and no High/Critical finding exists.
- `repair`: defects are actionable within the approved scope.
- `block`: resolution requires authority, unavailable provider/reviewer, credentials, external state, or a material plan change.
- `fail`: evidence shows the objective cannot be completed safely within the approved plan or repair limit.

Codex computes the run verdict; reviewers recommend but do not integrate. A run may reach `completed` only when:

1. Every required objective check passes at task and integration levels.
2. Required reviewer independence is satisfied.
3. Aggregate score is at least `80/100`.
4. No accepted High/Critical finding remains.
5. Task/result/delivery/review artifacts validate.
6. The integration branch contains only verified commits and integration checks pass.

For `repair`, create a new bounded task brief referencing accepted findings and failed check IDs. Re-run all checks affected by the repair plus the full required integration suite, then obtain fresh independent review. Permit no more than two repair cycles. Do not reuse the repairing agent as reviewer.

## Experience record

Record quality, repairs, final verdict, objective check results, cost, and latency separately. Human effectiveness score `1–5` is optional and never delays completion. A later routing decision may learn from the outcome only under [routing-history.md](routing-history.md); it may not weaken these gates.
