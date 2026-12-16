# Developer 2 — Implementation Assessment

_Branch: `Pako-S` (team convention is personal branches, e.g. `Ephraim's-branch`;_
_the brief's suggested `feature/ai-context-engine` was superseded by direct instruction)._  
_Date: 2026-12-09. Baseline: `main` @ `6905b76` + `Pako-S` @ `ffbe1b9`._

## What already exists

**From Developer 1 (merged on `main`)**
- Shared contracts in `src/shared/types.ts` (`PrContext`, `AnalysisResult`,
  `RiskFinding`, `Requirement`, `EvidenceReference`, …) — the single contract
  Developer 3 also consumes.
- Canonical retrieval: `retrieveContext` (`src/context/retrieve.ts`) over
  factory integration adapters (Bitbucket/Jira/Confluence), deterministic
  issue-key discovery (`src/context/issue-keys.ts`), typed limitations,
  truncation flags.
- Resolver boundary (`src/resolvers/service.ts`): `analyzePullRequest`
  calls `runAnalysis(context, requirements, [])`, then validates with the
  canonical gate (`src/analysis/validate.ts`) and `finalizeAnalysis`.
- Jira normalization incl. acceptance-criteria extraction
  (`src/integrations/jira/normalize.ts`).

**From Developer 2 (this branch)**
- Provider abstraction (`src/analysis/providers/`): `AIProvider`,
  `ProviderResponse`, selection, fallback provider, prompt builder.
- Safeguards (`src/analysis/safeguards.ts`): injection-pattern detection,
  citation verification, delegating validation/sanitization.
- Pure normalization helpers, context ranking, historical-bug matching,
  requirement extraction, unified-diff parser, heuristic + AI risk
  classifiers, evidence sanitization composed with the canonical gate.
- 156 passing tests (unit + integration), sample fixture, and
  `docs/AI_ARCHITECTURE.md` / `docs/AI_EVALUATION.md` / `docs/AI_BEHAVIOUR.md`.

## What can be reused
- `PrContext` contract and `retrieveContext` — no competing retrieval layer.
- `requirementsFromIssue` from Developer 1 — resolver passes its output to
  `runAnalysis`; we prefer caller requirements and only extract as fallback.
- Canonical validator + `finalizeAnalysis` — our sanitizer/provider wrapper
  delegates to it instead of maintaining a second schema.

## What is missing (gaps vs the Developer 2 brief, being closed on this branch)
1. **Per-requirement status** — only a `verified` boolean exists; the brief
   requires `supported_by_change | potential_gap | needs_human_verification |
   not_applicable`. Adding as optional, non-breaking fields on `Requirement`.
2. **Provider reliability** — no timeout/retry wrapper; prompts do not yet
   include diff content or explicit untrusted-data labelling. Token limits
   are declared in capabilities but not enforced on prompt size.
3. **Stage prompt templates** — one system prompt + builder today; brief asks
   for named templates per stage (extraction, relevance, comparison,
   historical bugs, risk, findings). The pipeline is single-call by design,
   so templates become named, used instruction blocks (plus an extraction
   template for the optional AI extraction path).
4. **Explainable historical-bug relevance** — `matchHistoricalBugs` discards
   ranking scores/reasons; brief §E requires explaining why a bug is relevant.
5. **Risk coverage** — no missing-test-evidence signal; security-sensitive
   changes only surface as generic regression risk.
6. **Test scenarios (§8)** — vague/conflicting requirements, requirement
   implemented in an unchanged file, weak/unrelated/multiple bugs, injection
   via Confluence/code comments, provider timeout/malformed output, empty and
   oversized contexts are not yet covered.

## Contract divergences (deliberate, per brief §3 "use existing contracts")
- Brief §6 proposes numeric `confidence: 0..1`, `EvidenceReference.sourceType`,
  `AnalysisResult.status: "partial"`, `analyzedAt`. The merged shared contract
  uses a `Confidence` enum, `EvidenceReference.type`, and
  `completed | incomplete | failed`. The merged contract wins — Developer 1's
  resolver and Developer 3's UI already depend on it. Noted here so the team
  can coordinate if a change is ever needed.

## Dependencies on other developers
- **Developer 1:** provider credential provisioning via Forge variables when a
  live model is selected (no secrets in repo/UI); any future contract change
  (e.g. numeric confidence) must be coordinated before adoption.
- **Developer 3:** consume optional `Requirement.status` /
  `statusExplanation` when rendering requirement coverage; no breaking change
  — `verified` remains populated exactly as before.
- **Team:** live AI provider selection (recommendation in
  `docs/AI_ARCHITECTURE.md` §Configuration) — until then the heuristic
  classifier is the deterministic fallback.

## Plan for this pass
1. Requirement statuses (`supported_by_change` / `potential_gap` /
   `needs_human_verification` / `not_applicable`) with conservative rules.
2. Provider timeout + bounded retry; prompt gains a size-bounded diff
   section, Jira descriptions, and explicit untrusted-data labelling.
3. Named stage prompt templates; optional AI requirement extraction with
   heuristic fallback.
4. Historical-bug `similarity` + `matchReasons` populated from ranking.
5. Missing-test-evidence and security-sensitive heuristics (evidence-based,
   conservative severities).
6. §8 test scenarios; docs; full gates; PR `Pako-S` → `main`.
