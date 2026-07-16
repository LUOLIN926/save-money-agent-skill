# Security Policy

## Supported versions

Security fixes are applied to the latest version on the `main` branch.

| Version | Supported |
| --- | --- |
| Latest `main` / latest release | Yes |
| Older snapshots | Best effort |

## Reporting a vulnerability

Please do not open a public issue for a vulnerability that could expose credentials, private code, prompts, repository identity, or allow command/path isolation bypass.

Use GitHub's private vulnerability reporting or a private security advisory for this repository. Include:

- affected version or commit;
- threat model and realistic impact;
- minimal reproduction steps;
- affected files or interfaces;
- suggested mitigation, if known.

Remove real credentials, private source, personal data, and production logs. Use synthetic examples.

The maintainer will acknowledge a complete report as soon as practical, investigate it, and coordinate disclosure after a fix or mitigation is available. Please allow reasonable time before public disclosure.

## Security boundaries

Important security properties include:

- no implicit shell execution for agent or test commands;
- immutable approved-plan and runtime-plan hashes;
- isolated worktrees and no automatic merge into the user's branch;
- allowed-path enforcement for write tasks;
- runtime executor/model eligibility checks;
- identity-blind independent review;
- credential and repository-identity redaction from global history.

Changes that weaken these boundaries require explicit security review and regression tests.
