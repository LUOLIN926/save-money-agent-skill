# Model Catalog

Generated from `model-catalog.json` (version 2.1). The JSON file remains authoritative.

## Executors

| Key | Adapter | Command | Minimum version | Availability | Roles | Capabilities |
|---|---|---|---|---|---|---|
| codex | codex | codex | unknown | probe | planner, implementer, tester, reviewer | {"structured_output":true,"streaming_json":true,"resume":true,"cancel":true,"worktree":true,"model_selection":true,"reasoning_effort":true,"sandbox":true} |
| claude-code | claude-code | claude | unknown | probe | implementer, tester, reviewer | {"structured_output":true,"streaming_json":true,"resume":true,"cancel":true,"worktree":true,"model_selection":true,"reasoning_effort":true,"sandbox":true} |
| qoder | qoder | qodercli | unknown | probe | implementer, tester, reviewer | {"structured_output":true,"streaming_json":true,"resume":true,"cancel":true,"worktree":true,"model_selection":true,"reasoning_effort":true,"sandbox":true} |
| generic | generic | unknown | unknown | manual | implementer, tester, reviewer | {"structured_output":false,"streaming_json":false,"resume":false,"cancel":true,"worktree":true,"model_selection":false,"reasoning_effort":false,"sandbox":false} |

## Models

| Key | Display name | Provider | Executor | Model/profile | Availability | Minimum executor | Context | Speed | Plan | Code | Reason | Test | Review | Pricing (per 1M) | Artificial Analysis ID/slug | Max class | Disallow |
|---|---|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---|---|---|---|
| codex-gpt-5.6-luna | GPT-5.6 Luna (Codex) | openai | codex | gpt-5.6-luna / unknown | probe | 0.144.0 | large | fast | 3 | 3 | 3 | 3 | 3 | miss 1 / hit 0.1 / out 6 | unknown / unknown | Standard | high-impact security or data decisions without stronger review |
| codex-gpt-5.6-terra | GPT-5.6 Terra (Codex) | openai | codex | gpt-5.6-terra / unknown | probe | 0.144.0 | large | balanced | 4 | 4 | 4 | 4 | 4 | miss 2.5 / hit 0.25 / out 15 | unknown / unknown | Hard | sole reviewer for Critical security or irreversible data work |
| codex-gpt-5.6-sol | GPT-5.6 Sol (Codex) | openai | codex | gpt-5.6-sol / unknown | probe | 0.144.0 | very-large | slower | 5 | 5 | 5 | 5 | 5 | miss 5 / hit 0.5 / out 30 | unknown / unknown | Critical |  |
| claude-haiku-alias | Claude Code Haiku alias | anthropic | claude-code | haiku / unknown | probe | unknown | medium | fast | 2 | 2 | 2 | 2 | 2 | miss unknown / hit unknown / out unknown | unknown / unknown | Tiny | security-sensitive implementation, public API design, architecture decisions |
| claude-sonnet-alias | Claude Code Sonnet alias | anthropic | claude-code | sonnet / unknown | probe | unknown | large | balanced | 4 | 4 | 4 | 4 | 4 | miss unknown / hit unknown / out unknown | unknown / unknown | Hard | sole Critical security review |
| claude-opus-alias | Claude Code Opus alias | anthropic | claude-code | opus / unknown | probe | unknown | very-large | slower | 5 | 5 | 5 | 5 | 5 | miss unknown / hit unknown / out unknown | unknown / unknown | Critical |  |
| claude-glm-5.2-profile | GLM-5.2 via user-managed Claude Code profile | z-ai | claude-code | GLM-5.2 / user-managed-glm-5.2 | manual | unknown | very-large | slower | 4 | 5 | 5 | 4 | 4 | miss unknown / hit unknown / out unknown | unknown / unknown | Critical | use before profile and actual model mapping are verified |
| qoder-lite-tier | Qoder Lite tier | qoder | qoder | lite / unknown | probe | unknown | medium | fast | 2 | 2 | 2 | 2 | 2 | miss unknown / hit unknown / out unknown | unknown / unknown | Tiny | security-sensitive or broad work |
| qoder-efficient-tier | Qoder Efficient tier | qoder | qoder | efficient / unknown | probe | unknown | medium | fast | 3 | 3 | 3 | 3 | 3 | miss unknown / hit unknown / out unknown | unknown / unknown | Standard | sole high-risk review |
| qoder-auto-tier | Qoder Auto tier | qoder | qoder | auto / unknown | probe | unknown | large | balanced | 4 | 4 | 4 | 4 | 4 | miss unknown / hit unknown / out unknown | unknown / unknown | Hard | sole Critical review when underlying model identity is unknown |
| qoder-performance-tier | Qoder Performance tier | qoder | qoder | performance / unknown | probe | unknown | large | balanced | 4 | 4 | 4 | 4 | 4 | miss unknown / hit unknown / out unknown | unknown / unknown | Hard | sole Critical review when underlying model identity is unknown |
| qoder-ultimate-tier | Qoder Ultimate tier | qoder | qoder | ultimate / unknown | probe | unknown | very-large | slower | 5 | 5 | 5 | 5 | 5 | miss unknown / hit unknown / out unknown | unknown / unknown | Critical | different-provider proof when underlying model identity is unknown |
| qoder-qwen3.7-plus-manual | Qwen3.7 Plus via Qoder (manual example) | alibaba-qwen | qoder | qwen3.7-plus / unknown | manual | unknown | large | balanced | 4 | 4 | 4 | 4 | 4 | miss unknown / hit unknown / out unknown | unknown / unknown | Hard | any task before the current account reports the exact model ID |
| generic-manual-agent | Generic configured CLI agent | user-defined | generic | generic-manual-agent / user-defined | manual | unknown | medium | balanced | 1 | 1 | 1 | 1 | 1 | miss unknown / hit unknown / out unknown | unknown / unknown | Tiny | selection before manual capability validation, planning controller |

## Model guidance

### GPT-5.6 Luna (Codex)

- Strengths: Fast, cost-efficient Codex work for bounded everyday tasks.
- Avoid for: Hard/Critical planning, subtle architecture, or sole high-stakes review.
- Notes: Availability is runtime-probed. Public API list pricing is recorded for comparison; subscription/credit consumption may differ and must come from observed executor usage.

### GPT-5.6 Terra (Codex)

- Strengths: Balanced capability, speed, and cost for broad implementation and Hard tasks.
- Avoid for: Unassisted Critical planning or the only safety review for irreversible changes.
- Notes: Availability is runtime-probed. Public API list pricing is recorded for comparison; subscription/credit consumption may differ and must come from observed executor usage.

### GPT-5.6 Sol (Codex)

- Strengths: Complex planning, long-horizon implementation, architecture, difficult debugging, and high-stakes review.
- Avoid for: Routine work where a lower-cost eligible Codex model clears every gate.
- Notes: Preferred Critical planner only when doctor confirms CLI version, account access, and requested effort. Public API list pricing is recorded for comparison; subscription/credit consumption may differ.

### Claude Code Haiku alias

- Strengths: Cheap exploration, mechanical edits, and bounded low-risk checks.
- Avoid for: Subtle debugging, broad features, architecture, or security-sensitive work.
- Notes: Alias target and access vary by Claude Code account and configuration; doctor must probe.

### Claude Code Sonnet alias

- Strengths: General implementation, debugging, tests, refactors, and independent review.
- Avoid for: Sole reviewer or implementer for the highest-risk irreversible changes.
- Notes: Alias target and access vary by Claude Code account and configuration; doctor must probe.

### Claude Code Opus alias

- Strengths: Complex implementation, difficult debugging, migrations, and high-capability independent review.
- Avoid for: Routine work where a lower-cost eligible route clears every gate.
- Notes: Alias target and access vary by Claude Code account and configuration; doctor must probe.

### GLM-5.2 via user-managed Claude Code profile

- Strengths: Long-horizon implementation and large-context analysis through a user-configured Z.AI route.
- Avoid for: Any task when the profile, endpoint, or actual model mapping is unverified.
- Notes: Illustrative manual profile. The plugin never writes or reads its API key or global Claude configuration.

### Qoder Lite tier

- Strengths: Quick validation and simple bounded logic; Qoder documents this tier as free.
- Avoid for: Broad implementation, architecture, or high-confidence review.
- Notes: Tier membership can change; runtime access is authoritative.

### Qoder Efficient tier

- Strengths: Cost-conscious daily coding, basic generation, and unit tests.
- Avoid for: Hard architecture, subtle debugging, or Critical review.
- Notes: Qoder documents this as a low-credit tier; actual credit use is runtime evidence.

### Qoder Auto tier

- Strengths: Account-managed balance for multi-step daily and complex coding work.
- Avoid for: Provider-independent review when runtime cannot identify the underlying provider.
- Notes: Underlying model mix is controlled by Qoder and can change. Treat provider independence conservatively.

### Qoder Performance tier

- Strengths: Challenging engineering, large codebases, architecture, and refactoring.
- Avoid for: Different-provider proof when the selected underlying model is unavailable.
- Notes: Qoder documents this as a high-credit tier; actual credit use is runtime evidence.

### Qoder Ultimate tier

- Strengths: Maximum Qoder tier for complex systems and difficult analysis.
- Avoid for: Routine work or any review that requires known provider identity when it is not exposed.
- Notes: Qoder documents this as its highest-credit tier; runtime evidence controls access and provider independence.

### Qwen3.7 Plus via Qoder (manual example)

- Strengths: Illustrative provider-specific coding route when explicitly available to the account.
- Avoid for: Selection based only on this static catalog row.
- Notes: Not asserted as currently available. Keep manual until Qoder runtime discovery returns this exact enabled ID.

### Generic configured CLI agent

- Strengths: Extension point for a locally validated non-shell CLI adapter.
- Avoid for: Any unvalidated executable, model, output parser, or permission model.
- Notes: Replace placeholder capability scores only with observed, reviewed evidence. Never store credentials in the catalog.

## Sources

- https://help.openai.com/en/articles/20001354-gpt-56-in-chatgpt
- https://developers.openai.com/api/docs/models/gpt-5.6-sol
- https://developers.openai.com/api/docs/models/gpt-5.6-terra
- https://developers.openai.com/api/docs/models/gpt-5.6-luna
- https://learn.chatgpt.com/docs/developer-commands?surface=cli#cli-codex-exec
- https://docs.qoder.com/en/cli/using-cli
- https://docs.qoder.com/en/cli/model
- https://docs.z.ai/devpack/tool/claude
- https://artificialanalysis.ai/data-api/docs
- https://artificialanalysis.ai/models/
- https://artificialanalysis.ai/methodology/coding-agents-benchmarking

## Routing policy

```json
{
  "difficulty": {
    "dimensions": [
      "ambiguity",
      "repository_breadth",
      "implementation_risk",
      "test_debug_burden",
      "security_data_risk",
      "context_size",
      "task_dependencies",
      "external_environment"
    ],
    "score_min": 0,
    "score_max": 3,
    "thresholds": {
      "Tiny": {
        "min": 0,
        "max": 5
      },
      "Standard": {
        "min": 6,
        "max": 10
      },
      "Hard": {
        "min": 11,
        "max": 16
      },
      "Critical": {
        "min": 17,
        "max": 24
      }
    },
    "force_critical_if": [
      "irreversible_change_score_3",
      "security_score_3",
      "authentication_score_3",
      "payment_score_3",
      "secrets_or_sensitive_data_score_3",
      "destructive_data_handling_score_3"
    ]
  },
  "quality_thresholds": {
    "Tiny": {
      "planner": {
        "planning": 2,
        "reasoning": 2
      },
      "implementer": {
        "coding": 2,
        "reasoning": 2
      },
      "tester": {
        "testing": 2
      },
      "reviewer": {
        "review": 2
      }
    },
    "Standard": {
      "planner": {
        "planning": 3,
        "reasoning": 3
      },
      "implementer": {
        "coding": 3,
        "reasoning": 3
      },
      "tester": {
        "testing": 3
      },
      "reviewer": {
        "review": 3,
        "reasoning": 3
      }
    },
    "Hard": {
      "planner": {
        "planning": 4,
        "reasoning": 4
      },
      "implementer": {
        "coding": 4,
        "reasoning": 4
      },
      "tester": {
        "testing": 4
      },
      "reviewer": {
        "review": 4,
        "reasoning": 4
      }
    },
    "Critical": {
      "planner": {
        "planning": 5,
        "reasoning": 5
      },
      "implementer": {
        "coding": 5,
        "reasoning": 5
      },
      "tester": {
        "testing": 5
      },
      "reviewer": {
        "review": 5,
        "reasoning": 4
      }
    }
  },
  "planner": {
    "controller": "codex",
    "by_class": {
      "Tiny": "lowest-cost eligible Codex",
      "Standard": "lowest-cost eligible Codex",
      "Hard": "high-capability Codex with high or xhigh reasoning",
      "Critical": "GPT-5.6 Sol xhigh/max when available, otherwise strongest eligible Codex equivalent"
    },
    "downstream_planning_allowed": false
  },
  "selection": {
    "strategy": "cheapest_eligible",
    "quality_before_cost": true,
    "external_benchmark_evidence_before_cost_when_comparable": true,
    "history_is_bounded_tiebreaker": true,
    "unknown_price_behavior": "use lowest capability tier that clears thresholds, then catalog order",
    "latency_tiebreaker": "prefer faster only after quality and cost tie"
  },
  "external_benchmarks": {
    "artificial_analysis": {
      "enabled": true,
      "authority": "advisory",
      "default_tier": "free",
      "cache_ttl_hours": 168,
      "maximum_stale_hours": 720,
      "missing_data_behavior": "unknown_without_penalty",
      "identity_matching": "stable_model_id_only",
      "fit_targets": {
        "Tiny": 0.25,
        "Standard": 0.4,
        "Hard": 0.6,
        "Critical": 0.75
      },
      "attribution": "Data source: Artificial Analysis",
      "source_url": "https://artificialanalysis.ai/"
    }
  },
  "concurrency": {
    "max_read_only_tasks": 3,
    "max_write_tasks": 2,
    "overlapping_write_paths": "serialize"
  },
  "execution": {
    "transient_start_retries": 1,
    "max_repair_cycles": 2,
    "preserve_evidence_on_stop": true,
    "integration_branch_pattern": "codex/orchestrator/<run-id>/integration",
    "merge_to_user_branch": false,
    "push_or_open_pr": false
  },
  "reviewer_independence": {
    "Tiny": {
      "reviewers": 1,
      "independent_from_implementer": true,
      "same_provider_different_model_fallback": true,
      "fallback_must_be_disclosed": true
    },
    "Standard": {
      "reviewers": 1,
      "independent_from_implementer": true,
      "same_provider_different_model_fallback": true,
      "fallback_must_be_disclosed": true
    },
    "Hard": {
      "reviewers": 2,
      "independent_from_implementer": true,
      "minimum_different_provider_reviewers": 1,
      "same_provider_fallback": false
    },
    "Critical": {
      "reviewers": 2,
      "independent_from_implementer": true,
      "minimum_different_provider_reviewers": 1,
      "same_provider_fallback": false
    }
  },
  "quality_gate": {
    "minimum_total": 80,
    "weights": {
      "correctness": 40,
      "tests": 20,
      "safety": 15,
      "maintainability": 15,
      "contract": 10
    },
    "all_required_tests_must_pass": true,
    "maximum_open_finding_severity": "Medium",
    "objective_evidence_overrides_model_score": true
  },
  "history": {
    "project_path": ".agent-routing/runs/<run-id>/outcome.jsonl",
    "global_path": "~/.codex/model-routing/outcomes.jsonl",
    "global_enabled": true,
    "global_anonymous_only": true,
    "minimum_similar_samples": 3,
    "virtual_prior_samples": 5,
    "virtual_prior_success": 0.8,
    "half_life_days": 90,
    "similarity_threshold": 0.6,
    "never_lower_safety_threshold": true
  }
}
```

## Outcome schema

```json
{
  "project_jsonl_path": ".agent-routing/runs/<run-id>/outcome.jsonl",
  "global_jsonl_path": "~/.codex/model-routing/outcomes.jsonl",
  "recommended_path": ".claude/model-routing-outcomes.md",
  "legacy_markdown_role": "import and readable export only; JSONL is authoritative",
  "human_score_optional": true,
  "effect_score_scale": {
    "1": "poor; wrong direction or heavy rework",
    "2": "weak; useful fragments but significant correction needed",
    "3": "acceptable; completed with normal review or small fixes",
    "4": "good; completed cleanly with minor edits",
    "5": "excellent; fast, accurate, and confidently usable"
  },
  "fields": [
    "date",
    "task_summary",
    "task_class",
    "planned_models",
    "actual_models",
    "cache_miss_input_tokens",
    "cache_hit_input_tokens",
    "cache_hit_rate",
    "output_tokens",
    "estimated_cost",
    "escalated_or_reworked",
    "effect_score",
    "lesson"
  ],
  "anonymous_global_fields": [
    "completed_at",
    "features.languages",
    "features.task_type",
    "features.risk_tags",
    "features.test_types",
    "features.context_tier",
    "features.role",
    "route.executor_key",
    "route.model_key",
    "route.provider",
    "task_class",
    "quality_score",
    "required_tests_passed",
    "repair_cycles",
    "final_status",
    "usage",
    "escalated",
    "human_effectiveness_score"
  ],
  "forbidden_global_fields": [
    "repository_name_or_path",
    "prompt_or_task_summary",
    "source_code_or_diff",
    "artifact_path",
    "username_or_hostname",
    "branch_commit_or_session_id",
    "url_header_or_environment_value",
    "credential_or_secret"
  ]
}
```
