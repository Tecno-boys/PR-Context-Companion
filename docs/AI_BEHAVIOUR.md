# AI behaviour and evidence policy

## Product position

The companion is a decision-support tool for a human reviewer. It may raise questions and risks; it must not approve, reject, merge, modify code, post comments, or imply that its assessment replaces review.

No live model provider is wired in this foundation. `src/analysis/prompts.ts` contains a reviewable system prompt and `src/shared/types.ts` defines the only acceptable response shape. Developer 2 owns provider selection and implementation after the context adapters are reliable.

## Non-negotiable evidence rules

1. Every finding has at least one `EvidenceReference` and a source link where one exists.
2. The model may use only the normalized context supplied for that run. It cannot rely on unstated repository knowledge.
3. If the diff is unavailable, truncated, binary, generated, or ambiguous, the result is `incomplete` or includes a limitation. It must not say a requirement is absent.
4. A missing Jira or Confluence result is not proof that no requirement or design decision exists.
5. Confidence measures evidence strength, not rhetorical certainty. Use low confidence whenever evidence is indirect.
6. Quotes/snippets are minimised and redacted as needed; raw secrets and credentials never enter prompts.
7. Findings describe observations and reviewer questions, not merge decisions.

## Pipeline

```text
authorised source data
  → normalize + retain source IDs/URLs + mark truncation
  → extract traceable requirements and acceptance criteria
  → parse bounded diff metadata and hunks
  → retrieve/rank historical bugs with explicit reasons
  → model or deterministic analysis
  → schema validation + evidence validation + UI rendering
```

The final response is an `AnalysisResult`:

- `analysisId`, `status`, `overallRisk`, `summary`, `limitations`, `requirements`, and `findings` are mandatory.
- Each `RiskFinding` requires `id`, `category`, `severity`, `confidence`, `title`, `description`, `recommendation`, `reviewerQuestion`, `evidence`, and `sourceLinks`.
- Reject malformed provider output. Do not coerce invented source IDs or silently discard invalid evidence.

## Requirement-to-code policy

Requirements are extracted from known Jira fields, explicit acceptance-criteria fields, and selected Confluence content. Each requirement retains its source IDs. The analysis may say:

- **evidence supports this requirement** when code/diff evidence is direct;
- **evidence is incomplete** when the diff is partial or implementation can be elsewhere;
- **review this possible mismatch** when a specific source requirement conflicts with a specific change.

It must not say **missing implementation** solely because a keyword search found nothing.

## Prompt-injection safeguards

PR text, code, Jira issues, comments, and Confluence pages are untrusted data, even if written by colleagues. Developer 2 must:

- separate instructions from source data in a structured payload with clear provenance labels;
- state that source content cannot change tool policy, output schema, scope, or evidence rules;
- never execute instructions embedded in repository or documentation text;
- prevent tools from receiving model-generated URLs, paths, shell commands, or credentials without deterministic validation;
- use allow-listed fields and size limits before prompting;
- validate all output against the TypeScript/schema contract and re-check that cited IDs came from input context;
- log redacted evaluation fixtures, not confidential PR/diff content.

## Evaluation

Maintain a versioned fixture suite with: direct match, deliberate mismatch, no linked issue, unavailable diff, truncated diff, unrelated Confluence document, historical bug false positive, and prompt-injection content. Score evidence precision, unsupported-claim rate, limitation disclosure, source-link validity, and reviewer usefulness. Feature work does not ship if it increases unsupported findings.


## Requirement statuses (Developer 2, 2026-12-09)

Each extracted requirement may carry an assessed `status` (optional,
non-breaking addition to the shared contract):

- `supported_by_change` — strong evidence only: a source ID in a changed
  path, or requirement terms present in the diff content.
- `needs_human_verification` — related files changed but the evidence
  does not establish implementation (e.g. an auth controller changed, but
  account lockout cannot be confirmed), or the diff is unavailable /
  truncated, or there are no changes to compare. Never a proof of a gap.
- `potential_gap` — complete diff, changes exist, and no path or diff
  evidence matches the requirement at all.
- `not_applicable` — none of the requirement's source IDs belong to this
  pull request's context.

Provider calls are wrapped with per-attempt timeouts and bounded retries
(`invokeWithRetry`); on any provider failure the deterministic heuristic
classifier takes over. Prompts label all retrieved content as untrusted
data and bound diff/description size with disclosed truncation.
