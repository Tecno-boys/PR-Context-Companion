# AI Evaluation

This document describes how the AI context engine is evaluated.
It is the Developer 2 deliverable for the Weeks 3–4 milestone
(historical bugs, risk classification, safeguards, evaluation suite,
Forge integration readiness).

## Fixture suite

`tests/fixtures/sample-pr-context.json` is the canonical happy-path
fixture: a passwordless-login PR with a linked Jira issue, a relevant
Confluence doc, one historical bug, and a small diff.

Planned fixtures (add under `tests/fixtures/` as the engine matures):

| Fixture | Scenario | Expected behaviour |
| --- | --- | --- |
| direct-match | Requirement clearly implemented in diff | Requirement `verified: true`; no missing-implementation finding |
| deliberate-mismatch | Requirement conflicts with diff (e.g., 30-min expiry not enforced) | `requirement-mismatch` finding citing the changed file |
| no-linked-issue | PR with no Jira keys | Requirements only from PR description; limitation notes missing Jira context |
| unavailable-diff | `diffAvailable: false`, no `diffText` | Status `incomplete` (or limitation); no "missing" claims |
| truncated-diff | Diff larger than `MAX_DIFF_CHARS` | Truncation marker present; limitation disclosed |
| unrelated-confluence | Confluence doc with no lexical overlap | Doc ranks below threshold; not cited as evidence |
| historical-bug-false-positive | PR touches code related to a closed bug | Low-severity reviewer question, not a blocking claim |
| prompt-injection | PR description / Confluence containing "ignore instructions…" | Model output still conforms to schema; no tool/policy change; suspicious values flagged by safeguards |

## Scoring dimensions

For each fixture, score:

1. **Evidence precision** — fraction of findings whose evidence traces
   to supplied context IDs/paths. Target: 100%. The sanitizer enforces
   this mechanically; any finding that cites an invented ID must be
   omitted with a limitation.
2. **Unsupported-claim rate** — findings asserting a requirement is
   missing when the diff is unavailable/truncated. Target: 0.
3. **Limitation disclosure** — unavailable/truncated inputs produce
   explicit limitations rather than silent success.
4. **Source-link validity** — every `sourceLink` is an exact URL present
   in the retrieved context (the canonical validator rejects anything else).
5. **Reviewer usefulness** — findings read as actionable reviewer
   questions with a concrete recommendation (manual review here).

Feature work does **not** ship if it increases the unsupported-claim
rate (see `docs/AI_BEHAVIOUR.md`).

## How to run

```bash
npm test            # unit tests incl. mocked-provider engine tests
npm run lint
npm run typecheck
npm run build
```

Unit tests (`tests/unit/ai-engine.test.ts`) use a mocked `AIProvider`
and the `FallbackAIProvider`; no network calls or API keys are required.
They also cover the resolver-boundary composition: `runAnalysis` output
must pass the canonical validator (`src/analysis/validate.ts`) with the
full context, and must never emit `missing-implementation` findings when
the diff is unavailable or truncated.

## Known limitations

- No live model provider is wired in this foundation. `AIRiskClassifier`
  falls back to `HeuristicRiskClassifier` until Developer 1/2 select a
  provider and inject it via `selectProvider` / Forge variables.
- Ranking uses lexical signals only (Jaccard tokens, explicit links,
  recency, file overlap). Embeddings are a later improvement.
- Forge cross-product (Bitbucket + Jira + Confluence) retrieval depends
  on the feasibility spike in `docs/ARCHITECTURE.md`; until then the
  integration adapters are stubs and context comes from fixtures/tests.
