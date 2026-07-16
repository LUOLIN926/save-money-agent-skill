# Executor Adapters and Capability Probing

## Common contract

Every adapter implements:

- `probe(config)`: return executable path, version, auth state, model/profile availability, capabilities, and diagnostic reasons without changing user configuration.
- `start(task, context)`: spawn one process with an executable plus argument array; return process/session metadata.
- `streamEvents(handle)`: normalize text/JSON/JSONL into timestamped events while retaining raw output.
- `cancel(handle)`: request graceful termination, then force-stop after the configured timeout.
- `resume(session, task, context)`: continue a supported session or return an explicit unsupported result.
- `collectUsage(events)`: return observed token, cache, credit, time, and cost data; unknown values remain `null`.
- `collectResult(events, process)`: validate the required output contract and return status, exit code, artifacts, and errors.

Never invoke a shell for adapter execution. Pass an executable and an argument array to the process API with `shell: false`; pass the prompt through stdin or a single literal argument. Reject NUL bytes, unknown placeholders, relative executables that escape the configured base, and Generic configurations containing shell operators as separate execution semantics. Do not log secrets or a full inherited environment.

## Probe and availability

Catalog availability has three meanings:

- `probe`: selectable only when runtime checks confirm executable, minimum version, authentication, requested role/capability, and model access.
- `manual`: disabled until the user confirms a separately configured profile/model and `doctor` verifies what it can without reading secrets.
- `disabled`: never select.

`doctor` is read-only. Report each executor/model as `enabled`, `manual`, or `disabled` with machine-readable reason codes such as `not_installed`, `version_too_old`, `not_authenticated`, `model_not_available`, `profile_unverified`, or `capability_missing`. A command existing on `PATH` is not proof of authentication or model access.

Normal `doctor` never calls a paid model. A paid access probe requires both `SAVE_MONEY_ROUTER_ENABLE_PAID_SMOKE=1` and an explicit `--paid-smoke <model-key>` list. `assess` may run that same opt-in probe or consume a saved `--doctor-report`; its catalog hash must match, and the selected model statuses are embedded in the approved plan.

Version comparison uses numeric dot-separated components after removing a leading `v`; missing components are zero and prerelease builds sort below the matching release. When a version cannot be parsed and a minimum exists, disable the dependent route.

## Codex adapter

- Executable: `codex`.
- Probe with `codex --version` and non-mutating status/config surfaces available in the installed release. Do not make a paid model call during normal `doctor`.
- Execute non-interactively with `codex exec --json --output-schema <schema-file>` plus model, reasoning effort, sandbox, working directory, and other approved literal arguments.
- Capture JSONL events, thread/session ID, usage, final structured result, stderr, exit code, and signal.
- Resume only through the installed CLI's documented exec resume surface. If the version lacks it, report unsupported instead of replaying the task.
- GPT-5.6 Sol/Terra/Luna require Codex CLI `0.144.0` or later in this catalog and remain subject to account/plan probing. Older versions disable those rows.
- Only Codex may fill the planner role.

## Claude Code adapter

- Executable: `claude`.
- Probe with `claude --version` and an available read-only authentication/status check. Do not alter `~/.claude`.
- Execute with print mode and structured streaming: `claude -p --output-format stream-json --json-schema <schema>` plus approved model, effort, permission mode, and literal working-context arguments.
- Capture session ID, stream events, usage, result, stderr, exit code, and signal. Resume only when the installed CLI supports the recorded session.
- Built-in aliases `haiku`, `sonnet`, and `opus` remain runtime-probed; the catalog does not guarantee account availability.
- Treat GLM-5.2 as a user-managed Claude Code profile. Never create, edit, display, or persist its API token/base URL. Keep it `manual` until the user configures it and runtime evidence confirms the mapping.

## Qoder adapter

- Executable: `qodercli`.
- Probe version/authentication and, where exposed, the account's available models. Missing Qoder is a normal disabled diagnostic, not a workflow crash.
- Execute non-interactively with `qodercli -p --output-format=stream-json`, an approved tier/model, permission mode, session controls, and worktree/working directory arguments supported by the installed version.
- Prefer stable tier IDs `lite`, `efficient`, `auto`, `performance`, and `ultimate`. Treat frontier/specific IDs as volatile and require runtime discovery.
- `qwen3.7-plus` is an illustrative manual row only. Never enable it unless the current account reports that exact usable model ID.
- Capture session ID, events, credit/usage values when emitted, final result, stderr, exit code, and signal.

## Generic adapter

Generic is an explicit escape hatch, not a shell wrapper. Its user configuration contains:

```json
{
  "executable": "/absolute/path/to/agent",
  "args": ["--prompt", "{prompt_file}", "--output", "{result_file}"],
  "output_format": "jsonl",
  "version_args": ["--version"],
  "working_directory": "{worktree}"
}
```

Allowed placeholders are `{prompt_file}`, `{task_file}`, `{result_file}`, `{schema_file}`, `{worktree}`, `{session_id}`, and `{model}`. Expand each placeholder as one argument value; never reparse it. Supported output formats are `text`, `json`, and `jsonl`. A Generic route is always `manual` until its executable, version probe, structured-result behavior, permissions, and cancellation behavior have been validated.

## Failure handling and evidence

- Retry one transient launch failure such as a temporary resource error. Do not retry `ENOENT`, version, auth, permission, schema, or model-access failures automatically.
- Apply task timeouts without deleting partial artifacts. Mark timeout separately from cancellation.
- Preserve raw stdout/stderr and normalized events after redaction. Redact token-like environment keys, authorization headers, URL credentials/query secrets, and configured secret patterns.
- A zero process exit with missing/invalid `result.json` is a contract failure, not success. A valid model result cannot override a nonzero required test exit.
