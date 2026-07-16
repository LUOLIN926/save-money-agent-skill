# Contributing

Thank you for helping improve Save Money Model Router.

## Before opening a change

- Search existing issues and pull requests first.
- Use an issue for material workflow, schema, security-policy, or compatibility changes.
- Never include API keys, access tokens, private prompts, repository contents, or production logs.
- Keep Codex as the planning controller. Downstream executors may implement, test, or review bounded tasks.
- Preserve the safety rule that cost and history cannot bypass capability, testing, review, or approval gates.

## Development setup

Requirements:

- Node.js 18.18 or later
- Git with worktree support
- Optional: Codex CLI and Claude Code for local plugin validation

Run the zero-dependency test suite:

```bash
node --test save-money-model-router/skills/route-models/scripts/tests/*.test.mjs
node save-money-model-router/skills/route-models/scripts/router.mjs catalog validate
```

When the corresponding tools are installed, also run:

```bash
python3 "${CODEX_HOME:-$HOME/.codex}/skills/.system/skill-creator/scripts/quick_validate.py" \
  save-money-model-router/skills/route-models
claude plugin validate ./save-money-model-router --strict
```

Paid-model smoke tests are opt-in and are not required for ordinary contributions.

## Change expectations

- Add or update tests for behavior changes.
- Keep English and Chinese README content synchronized.
- Update `model-catalog.json` first, then regenerate its Markdown mirror:

```bash
node save-money-model-router/skills/route-models/scripts/router.mjs catalog sync-md
```

- Preserve zero third-party runtime dependencies in the orchestrator unless a proposal explains why that constraint should change.
- Use executable-plus-argument arrays; do not introduce implicit shell command construction.
- Do not weaken redaction, worktree isolation, immutable plan hashing, reviewer independence, or objective test gates.
- Keep provider credentials and global provider configuration user-owned.

## Pull requests

Pull requests should explain:

- the problem and intended behavior;
- workflow, schema, or compatibility impact;
- security and privacy considerations;
- exact validation commands and results;
- any remaining limitations or follow-up work.

Small, focused pull requests are easier to review. By contributing, you agree that your contribution is licensed under the repository's MIT License.
