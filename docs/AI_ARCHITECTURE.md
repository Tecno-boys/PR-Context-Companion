# AI Architecture

This document describes the AI context engine in PR Context Companion.
It implements the pipeline from `docs/AI_BEHAVIOUR.md` and produces the
`AnalysisResult` contract defined in `src/shared/types.ts`.

## Design principles

- **Evidence-first.** Every finding must trace to a concrete source ID,
  file path, or document present in the supplied context. Unsupported
  claims are dropped and recorded as limitations, never silently kept.
- **Conservative confidence.** When evidence is indirect, confidence is
  `low`. A requirement without matched code evidence is "unverified",
  never "missing", unless direct diff evidence exists.
- **Graceful degradation.** If no AI provider is configured, the
  `HeuristicRiskClassifier` produces deterministic findings so the UI
  always renders something useful. The pipeline never throws to the UI.
- **Prompt-injection safe.** PR text, Jira fields, Confluence bodies and
  diffs are treated as untrusted data. Instructions live only in the
  system prompt; source content is labelled as data.
- **Read-only.** The engine never approves, rejects, merges, comments,
  or mutates code. Findings are reviewer questions only.

## Pipeline

```text
PrContext (canonical retrieval: src/context/retrieve.ts -> retrieveContext,
           built on the factory integration adapters)
  -> pure normalization helpers            (src/context/normalization)
  -> rank context items                    (src/context/ranking)
  -> prioritize and dedupe retrieved issues/docs  (src/analysis/index.ts)
  -> match historical bugs                 (src/context/historical-bugs)
  -> extract requirements                  (src/analysis/requirement-extraction)
  -> verify requirements vs changed files  (requirement-extraction)
  -> parse unified diff                    (src/analysis/diff-analysis)
  -> classify risks (AI or heuristic)      (src/analysis/risk-classification)
  -> sanitize unsupported findings         (providers/provider)
  -> canonical validate + finalize gate    (src/analysis/validate.ts)
  -> AnalysisResult                        (src/shared/types.ts)
```

## Modules

### `src/analysis/providers/provider.ts`

Single contract for LLM invocation. Defines `AIProvider` (capabilities +
invoke), `ProviderResponse`, provider selection, `invokeWithRetry`
(per-attempt timeout via `AIRequest.timeoutMs`, bounded retries with
backoff, never throws — failures return an error envelope so callers
degrade to heuristics), `validateAnalysisResult`
(structural schema check), `sanitizeFindings` (evidence must trace to
known context IDs; unsupported findings become limitations),
`collectContextIds`, `ANALYSIS_SYSTEM_PROMPT`, and
`buildAnalysisUserPrompt` (provenance-labelled user prompt).

Security rules enforced here:

- The user prompt opens with an explicit untrusted-data banner, labels
  every source block as evidence (never instructions), includes a
  size-bounded diff section (30k chars, truncation disclosed) and
  truncated Jira descriptions, and carries named stage instruction
  blocks (relevance, requirement-to-code comparison, historical bugs,
  risk classification, findings format) in addition to the system
  prompt. The extraction stage has its own template
  (`EXTRACTION_SYSTEM_PROMPT` / `buildExtractionUserPrompt`, re-exported
  from `src/analysis/prompts.ts`).
- System prompt explicitly forbids approving/rejecting/merging and
  requires one strict JSON object matching `AnalysisResult`.
- User prompt labels each source block (PR, requirements, code changes,
  historical bugs, Confluence) so the model can cite real IDs/paths.
- `validateAnalysisResult` here is a thin throwing wrapper over the
  canonical gate in `src/analysis/validate.ts` (the same validator the
  resolver boundary uses), so there is a single schema/evidence source
  of truth: missing fields, invalid enum values, over-long text,
  citations to unretrieved issues/docs/bugs/files, and
  `missing-implementation` claims on unavailable/truncated diffs are
  all rejected.
- `sanitizeFindings` rejects duplicate finding IDs, empty evidence, and
  evidence/sourceLinks that do not trace to the run context. Source
  links must be exact URLs present in the retrieved context (file
  paths belong in evidence ids); absence claims are dropped when the
  diff is unavailable or truncated. Dropped findings become explicit
  limitations.

### `src/analysis/providers/fallback.ts`

`FallbackAIProvider` reports `available: false` and returns an error
envelope. The pipeline degrades to heuristic analysis and ultimately to
an `incomplete` result with a limitation when no provider is available.

### `src/analysis/safeguards.ts`

Prompt-injection and output safeguards:

- `containsSuspiciousValue` detects command hints (`shell`, `bash`,
  `curl`, `wget`), credential hints, raw URL-with-credentials, and
  email-looking strings in source values.
- `isSafeString` rejects control characters and suspicious values.
- `verifyCitations` reports evidence IDs / ID-shaped summaries that do
  not appear in the run context.
- `validateAnalysisResult` / `sanitizeFindings` / `collectKnownIds`
  delegate to the canonical validator (`src/analysis/validate.ts`) and
  the provider sanitizer, so the heuristic and AI paths share one gate.
- `verifyCitations` also checks `sourceLinks` against known context
  URLs.
- `collectKnownIds` builds the allow-list of citable IDs.
- `incompleteResult` / `failedResult` build graceful-degradation
  results with explicit limitations.

### `src/analysis/requirement-extraction.ts`

- `extractRequirements(text, source, sourceIds)` parses free text:
  explicit `Requirement:` / `User story:` markers, "As a ... I want"
  stories, and bullets under `Requirements` / `Acceptance criteria`
  headings. Acceptance-criteria bullets attach to the current requirement.
- `extractRequirementsFromContext(context)` merges Jira, Confluence and
  PR-description sources, deduplicates by normalised text, and renumbers
  IDs deterministically (`req-1`, `req-2`, ...).
- `verifyRequirementsAgainstChanges` marks `verified: true` only when a
  changed file path contains a requirement source ID or a meaningful
  keyword. Unmatched requirements stay unverified, never "missing".
- `assessRequirementStatuses` adds the brief's four-way coverage status
  (`supported_by_change` / `potential_gap` / `needs_human_verification` /
  `not_applicable`, optional non-breaking fields on `Requirement`):
  strong evidence (source ID in a changed path, or requirement terms in
  the diff) supports a requirement; related-file changes without
  establishing evidence (the brief's account-lockout example) yield
  `needs_human_verification`; only a complete diff with no evidence at
  all yields `potential_gap`. Code tokens (`export`, `function`, …) are
  excluded from keyword matching so ubiquitous diff text cannot create
  false support.
- `extractRequirementsWithAI` is the optional provider-backed extraction
  stage (own system prompt, shape-validated, size-bounded); any failure
  falls back to the heuristic extractor. Provenance always comes from
  the caller, never from model output.

### `src/analysis/diff-analysis.ts`

Robust unified-diff parser:

- Splits on `diff --git` file sections.
- Detects added / modified / deleted / renamed files (`new file mode`,
  `deleted file mode`, `rename` lines).
- Parses hunks (`@@ -a,b +c,d @@`) with additions, deletions and context
  lines carrying line numbers.
- Detects language from file extension.
- `getChangeStats` aggregates totals by change type.

### `src/analysis/risk-classification.ts`

Two classifiers behind the `RiskClassifier` interface:

- `HeuristicRiskClassifier` (default fallback): deterministic rules for
  regression-risk (test/config/security/api/middleware paths), historical
  closed-bug mentions, large-change performance risk, security-sensitive
  paths (auth/token/credential/permission, low confidence — path evidence
  only), and missing-test-evidence (info severity when sources change
  without any test/spec files). Requirement findings are status-aware:
  `potential_gap` -> missing-implementation (medium/medium);
  `needs_human_verification` with related files changed -> a
  low-severity verification question. A missing-implementation finding is
  emitted only with a complete diff (never when the diff is
  unavailable/truncated), phrased as a reviewer question. All findings
  dedupe by ID, cite context evidence, and use only exact context URLs
  (or none) as source links.
- `AIRiskClassifier`: when a provider is available, builds the labelled
  prompt, invokes the provider (temperature 0.2 for determinism), validates
  the JSON, verifies citations, and falls back to the heuristic classifier
  on any provider/validation failure.

### `src/context/normalization/index.ts`

Turns raw Bitbucket/Jira/Confluence responses into `PrContext` with
truncation metadata and provenance:

- `normalizePullRequest` extracts Jira keys from linked fields, title,
  description and branch name (deduplicated) — never inferred by an LLM.
- `normalizeJiraIssue` / `normalizeConfluenceDocument` truncate bodies
  (`MAX_*_CHARS`) with ` … [truncated]` markers and record
  `descriptionTruncated` / `bodyTruncated`.
- `normalizeHistoricalBug`, `extractRequirementsFromJira`,
  `extractRequirementsFromConfluence` provide requirement extraction at
  the source.
- Canonical end-to-end retrieval is `retrieveContext` in
  `src/context/retrieve.ts` (factory integration adapters, issue-key
  discovery, truncation flags, typed limitations); this module does not
  re-implement retrieval. Jira status mapping and acceptance-criteria
  extraction delegate to `src/integrations/jira/normalize.ts`, and
  `extractRequirementsFromJira` prefers the dedicated
  acceptance-criteria field when retrieval populated it.

### `src/context/ranking/index.ts`

Relevance scoring so the model receives the most signal-rich, bounded
input:

- Jaccard token similarity for title/body.
- Explicit-link boost (issue key in PR title/description/branch/links).
- Recency decay (~1 year), file-overlap boost, high-severity boost for bugs.
- `filterByThreshold` (default `0.1`) and `takeTop` cap what is sent.

### `src/context/historical-bugs/index.ts`

Matches historical bugs via three strategies (title keyword search,
changed-file overlap, requirement keywords), deduplicates by key, maps
Jira statuses onto the `HistoricalBug` enum (`IN_PROGRESS`/`REOPENED`
→ `OPEN`), and returns ranked results capped by `maxResults` with
explainability populated: `similarity` (clamped ranking score 0..1) and
`matchReasons` from the ranker. Bugs are presented as risks deserving
attention, never as predicted regressions.

## Resolver-boundary composition

`src/resolvers/service.ts` calls `runAnalysis(context, requirements, [])`
with requirements from `requirementsFromIssue`, then re-validates with
`validateAnalysisResult(raw, context)` and `finalizeAnalysis`. To compose
cleanly, `runAnalysis`:

- derives code changes from `context.diffText` / `context.changedFiles`
  when the caller passes none,
- prefers caller-supplied requirements (extracting from context only as
  a fallback),
- sanitizes findings, applies `finalizeAnalysis` (context limitations
  become result limitations; limited contexts downgrade to
  `incomplete`), and guarantees the canonical validator passes before
  returning — otherwise findings are omitted with a limitation rather
  than throwing.

## Output contract

Every run returns an `AnalysisResult`:

- `analysisId`, `status` (`completed` | `incomplete` | `failed`),
  `overallRisk`, `summary`, `limitations`, `requirements`, `findings`.
- Each `RiskFinding` carries `id`, `category`, `severity`, `confidence`,
  `title`, `description`, `recommendation`, `reviewerQuestion`,
  `evidence`, and `sourceLinks`.
- Malformed provider output is rejected and converted to a limitation;
  unsupported findings are omitted with an explicit limitation entry.

## Configuration

No live provider is wired yet. The selected provider (a Forge-egress model
endpoint chosen by the team) must be implemented server-side behind
`AIProvider` and injected via `runAnalysis(..., { provider })` /
`AIRiskClassifier` / `selectProvider`. Secrets must live in encrypted Forge
variables only — never in `manifest.yml`, Custom UI, or `VITE_*` values.
Exact variables and the required egress change are specified in
`docs/AI_INTEGRATION_HANDOFF.md` §5. See `docs/AI_BEHAVIOUR.md` for the
security policy.

## Testing

- Unit tests in `tests/unit/ai-engine.test.ts` cover provider validation,
  sanitization, safeguards, normalization, ranking, historical-bug
  matching (incl. weak/unrelated/multiple bugs and relevance reasons),
  diff parsing, requirement extraction (clear/vague/conflicting/missing
  criteria), requirement status assessment (supported / lockout-style
  needs-verification / potential gap / not applicable), the heuristic
  classifier, prompt-injection labelling, fabricated-evidence rejection,
  malformed-output fallback, provider timeout/retry, and empty/oversized
  contexts — using a mocked `AIProvider` (no network, no API keys).
- Implementation assessment and contract-divergence notes:
  `docs/AI_IMPLEMENTATION_ASSESSMENT.md`.
- Sample fixture: `tests/fixtures/sample-pr-context.json`.
- Evaluation suite: `docs/AI_EVALUATION.md`.
