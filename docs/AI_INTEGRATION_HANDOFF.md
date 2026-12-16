# AI Integration Handoff — Developer 2 → Developer 1 / Developer 3

_Date: 2026-12-09. Branch: `Pako-S`, synced with `origin/main` (`1ba518d`, after PR #5 Developer 1 backend and PR #6 Developer 2 engine were merged)._

## 0. Readiness statement

The deterministic AI analysis pipeline is integrated with Developer 1's resolver and canonical validator and is ready for end-to-end testing with fake/live Atlassian fixtures.

Two things are **not** claimed:

1. **No live Atlassian verification has been performed by Developer 2.** Developer 1's adapters are tested with fakes; see `docs/INTEGRATIONS.md` §“Unverified until run against a live tenant”.
2. **No live model provider is wired.** `AIProvider` exists behind `src/analysis/providers/provider.ts`, but Developer 1 still needs to supply a server-side implementation/configuration. Until then `runAnalysis` uses the deterministic `HeuristicRiskClassifier`.

## 1. AI architecture overview

```text
Forge Custom UI card (Developer 3)
  -> invoke('analyzePullRequest', { manualIssueKeys?, siteId? })
  -> src/resolvers/service.ts :: analyzePullRequest
       -> loadContext -> retrieveContext (Developer 1 canonical retrieval)
       -> requirementsFromIssue over context.jiraIssues
       -> runAnalysis(context, requirements, [])        (Developer 2 entry point)
            1. requirements: caller-supplied wins; otherwise extract from context
            2. changes: parse context.diffText, else synthesize from changedFiles
            3. assessRequirementStatuses (conservative coverage statuses)
            4. AIRiskClassifier(provider | null)
                 provider path: labelled prompt -> invokeWithRetry (timeout/retry)
                                -> schema validation -> citation verification
                 fallback: HeuristicRiskClassifier (deterministic rules)
            5. sanitizeFindings (unsupported findings -> limitations)
            6. finalizeAnalysis + canonical validateAnalysisResult
       -> resolver re-validates with validateAnalysisResult(raw, context)
       -> finalizeAnalysis(validated, context)
  <- ResolverResult<PrAnalysisResponse> = { ok:true, data:{ context, analysis } }
```

Normalization/ranking note: Developer 1's `retrieveContext` is the canonical normalization and bounding layer (issue-key discovery/verification, truncation flags, Confluence relevance ordering, historical-bug ranking). Developer 2 does not run a competing retrieval pass; `src/context/normalization/` and `src/context/ranking/` are reusable helpers, and historical-bug ranking is used by `matchHistoricalBugs`. The heuristic classifier also consumes `context.historicalBugs` supplied by Developer 1 before unioning recomputed matches.

Pipeline entry point: `runAnalysis(context, requirements, changes, options?)` in `src/analysis/index.ts`. The optional fourth argument is dependency injection only:

```ts
runAnalysis(context, requirements, [], { provider }) // provider: AIProvider | null
```

Existing 3-argument calls remain compatible. If no explicit provider is passed, the legacy `globalThis.aiProvider` test/host seam is still honoured; production Forge wiring should use the explicit option/provider factory, not a global.

## 2. Input contract (`PrContext`, Developer 1-owned)

Source of truth: `src/shared/types.ts`. The AI engine consumes exactly this normalized context; it does not call Bitbucket/Jira/Confluence itself.

| Field | AI consumption |
| --- | --- |
| `pullRequest` | Title/description/linked keys/URL used for requirement extraction fallback, prompt context, source-link validation. |
| `repository` | Prompt context and known-ID collection. |
| `jiraIssues[]`, `jiraIssue?` | Resolver passes `requirementsFromIssue` output into `runAnalysis`; descriptions/acceptance criteria are prompt evidence. Unavailable criteria are never invented. |
| `confluenceDocuments[]` | Prompt evidence and extraction fallback. Empty list plus Dev 1 limitation is surfaced; no document is fabricated. |
| `historicalBugs[]` | Consumed directly by heuristic findings (closed bugs) and by the AI prompt, including `similarity`/`matchReasons` when Developer 1 supplied them. Absence is reported as a limitation by retrieval, not as “no bugs exist”. |
| `changedFiles[]` | File-level evidence; synthesized `CodeChange[]` when no parseable diff exists. |
| `diffAvailable`, `diffText?` | Parsed by Developer 2's unified-diff parser. Positive evidence may be used even from a truncated diff. |
| **`diffTruncated`** | Partial evidence: requirement status becomes `needs_human_verification` without positive evidence; `missing-implementation` findings are rejected by sanitizer and canonical validator; final status is forced `incomplete`. |
| **`changedFilesTruncated`** | Partial file evidence: same absence-claim ban as truncated diff; no `potential_gap` conclusion from an incomplete file list; final status forced `incomplete`. |
| **`issueKeyCandidates[]`** | Retrieval-state evidence. Candidate keys count as known PR context IDs for `not_applicable` assessment; their `verified`/`forbidden`/`error`/`not-found-or-no-access`/`unchecked` state is included in the AI prompt. Empty array is valid. Only retrieved Jira issues produce resolver requirements. |
| **`limitations[]`** | Every message is preserved in `AnalysisResult.limitations` by `finalizeAnalysis`; any `warning` forces `incomplete`; limitations are also labelled prompt data for a live model. |

Requirement coverage statuses are optional, backwards-compatible additions on `Requirement`:

- `supported_by_change` — source ID in a changed path or requirement terms in diff.
- `potential_gap` — complete diff **and** complete changed-file list, changes exist, no matching evidence.
- `needs_human_verification` — related evidence or incomplete/ambiguous evidence; never proof of a gap.
- `not_applicable` — none of the requirement's source IDs belong to this PR context (empty `issueKeyCandidates` does not break retrieved-issue recognition).

## 3. Output contract (`PrAnalysisResponse`, Developer 3-owned consumption)

`analyzePullRequest` returns `ResolverResult<PrAnalysisResponse>`:

```ts
{
  ok: true,
  data: {
    context: PrContext,
    analysis: AnalysisResult
  }
}
```

`AnalysisResult` fields the frontend may rely on:

| Field | Frontend use |
| --- | --- |
| `analysisId`, `status` (`completed` \| `incomplete` \| `failed`) | Render completeness explicitly; `incomplete` is a normal partial-result state, not an exception. |
| `overallRisk` | Shared `Severity` enum: `critical` \| `high` \| `medium` \| `low` \| `info`. |
| `summary`, `limitations[]` | Show summary plus every limitation; limitations explain missing/truncated sources. |
| `requirements[]` | `id`, `text`, `source`, `sourceIds`, `acceptanceCriteria`, `verified`, optional `status`, optional `statusExplanation`. Treat `status` as optional for older payloads; fall back to `verified`. |
| `findings[]` | `id`, `category`, `severity`, `confidence` (`high` \| `medium` \| `low`), `title`, `description`, `recommendation`, `reviewerQuestion`, `evidence[]`, `sourceLinks[]`. Evidence references use shared `type`/`id`/`url`/`summary`/`snippet`; `sourceLinks` contains only exact URLs present in `context` (or is empty). |

Example (abbreviated, valid against `tests/fixtures/sample-pr-context.json` shapes):

```json
{
  "ok": true,
  "data": {
    "context": { "pullRequest": { "key": "PRJ-123" }, "issueKeyCandidates": [], "limitations": [] },
    "analysis": {
      "analysisId": "analysis-1733700000000-1234",
      "status": "completed",
      "overallRisk": "low",
      "summary": "Analyzed PRJ-123 against 1 requirement(s); 1 finding(s) raised for reviewer attention. No automatic approval, rejection, or merge recommendation is made.",
      "limitations": [],
      "requirements": [{
        "id": "req-1",
        "text": "Users must be able to log in without a password",
        "source": "Jira PRJ-123",
        "sourceIds": ["PRJ-123"],
        "acceptanceCriteria": ["Magic link is sent", "Expires in 30 min"],
        "verified": true,
        "status": "supported_by_change",
        "statusExplanation": "Requirement terms appear in the available diff content."
      }],
      "findings": [{
        "id": "f-historical-PRJ-999",
        "category": "regression-risk",
        "severity": "low",
        "confidence": "low",
        "title": "PR mentions historical bug PRJ-999 which is already closed",
        "description": "Verify if this change reintroduces the same issue",
        "recommendation": "Does this change touch code related to bug PRJ-999?",
        "reviewerQuestion": "Does this change match the code areas mentioned in the historical bug?",
        "evidence": [{ "type": "historicalBug", "id": "PRJ-999", "summary": "Magic link expiry redirect loop" }],
        "sourceLinks": ["https://acme.atlassian.net/browse/PRJ-999"]
      }]
    }
  }
}
```

### Frontend compatibility finding

`src/frontend/App.tsx` currently calls only `getBootstrap`; it does **not** yet invoke `analyzePullRequest` or render `AnalysisResult`. The contract is compatible, but Developer 3 still needs to wire the invoke call and rendering (summary/risk, requirement statuses + explanations, findings/evidence links, limitations, and partial/incomplete states). Also note `AppBootstrap.capabilities.analysis` is still the literal `'not-run'` in the shared type/bootstrap resolver; Developer 1/3 should update that capability reporting if the UI needs it — Developer 2 did not change that shared contract unilaterally.

## 4. Validation behaviour (Developer 1 gate preserved)

`src/analysis/validate.ts` remains the single canonical gate and is applied twice: inside `runAnalysis` after sanitization, and again by the resolver before returning. It was strengthened, not weakened: optional `Requirement.status` must be one of the four shared statuses and `statusExplanation`, when present, must be a non-empty bounded string; absence claims are also rejected when `changedFilesTruncated` is true.

The gate enforces: required fields and enum values; finding/requirement text bounds; at most 50 findings; every finding has evidence; cited Jira keys, Confluence IDs, bug keys, file paths and URLs exist in the supplied `PrContext`; no `missing-implementation` claim on unavailable/truncated diff or truncated changed-file list.

Failure handling: unsupported provider/heuristic findings are omitted with explicit limitations inside `runAnalysis`; if a candidate still fails canonical validation, findings are omitted and status becomes `incomplete` rather than throwing malformed output to the UI. If the resolver boundary ever receives invalid output, it returns the existing typed `bad-response` `ResolverError`.

## 5. Provider configuration requirements (Developer 1 must provide)

Current state: `AIProvider` (`capabilities()` + `invoke(AIRequest)` + `ProviderResponse`) and `invokeWithRetry` are implemented/tested. No concrete HTTP model client is wired, and `.env.example` contains only non-secret routing placeholders (`AI_PROVIDER=not-configured`, `AI_MODEL=not-configured`). Do not put keys in `.env.example`, `manifest.yml`, Custom UI, or any `VITE_*` variable.

For live integration Developer 1 must:

1. Select the model/provider with the team (criteria below) and implement **one** server-side `AIProvider` adapter behind the existing interface — no pipeline changes should be needed.
2. Inject it server-side into the resolver composition (explicit `runAnalysis(..., { provider })` or a small provider factory owned by the Forge backend).
3. Set these Forge variables per environment (secrets encrypted):

   ```bash
   forge variables set AI_PROVIDER <openai-compatible|anthropic|...-selected-value> -e development
   forge variables set AI_MODEL <exact-model-id> -e development
   forge variables set --encrypt AI_API_KEY -e development   # prompts for the value; server-side only
   # Only if the selected endpoint is not the vendor default:
   forge variables set AI_BASE_URL <https-endpoint> -e development
   ```

4. Add that endpoint's **exact host** to `manifest.yml` `permissions.external.fetch.backend` before deploy. The manifest currently allows only `*.atlassian.net`; a model API will be rejected by Forge egress until its host is declared. Prefer narrowing the Atlassian wildcard to the exact site at the same time.
5. Keep the adapter contract: structured/JSON-only response, per-attempt timeout (current classifier default 15s), bounded retry (current default 1 retry), `maxTokens` respected (classifier requests 2000), and generic errors only — never log prompts containing secrets, API keys, or raw provider payloads beyond diagnostics already used.

Existing context-size controls the adapter inherits: canonical text bound 5,000 chars; prompt diff section bounded to 30,000 chars with disclosed prompt truncation; Jira descriptions sliced to 1,500 chars in the analysis prompt; extraction prompt bounded to 20,000 chars; provider `maxInputTokens` is available via `capabilities()` for the adapter/future factory to enforce.

Model-selection recommendation (team decision required; no credentials invented here): choose a single model-agnostic HTTP adapter targeting an OpenAI-compatible structured-output endpoint **only if** the team approves that vendor's data-retention/region terms for PR/Jira/Confluence content; otherwise use the already-approved Atlassian/enterprise endpoint behind the same `AIProvider` interface. Non-negotiable selection criteria: strict JSON/schema output, timeout reliability, no training on submitted data / acceptable retention, region controls, cost per analysis, and Forge egress support. Constants/pricing were not verified in this pass and must be checked at selection time.

## 6. Forge integration requirements

Already provided by Developer 1 (see `docs/INTEGRATIONS.md`): Bitbucket read scopes, shared read-only Atlassian token variables (`ATLASSIAN_SITE_URL`, `ATLASSIAN_API_EMAIL`, encrypted `ATLASSIAN_API_TOKEN`), retrieval bounds/timeouts, typed limitations. Developer 2 changes do not require new Bitbucket/Jira/Confluence scopes. The only Forge changes needed for a live model are the provider variables and egress entry in §5.

Live-verification reminder: mocked/fake tests do not prove live Atlassian or model calls work. Run Developer 1's live-tenant checklist in `docs/INTEGRATIONS.md` before claiming end-to-end live success.

## 7. Error handling matrix

| Situation | Behaviour |
| --- | --- |
| Provider not configured | Deterministic heuristic findings; no exception. |
| Provider timeout / transient error | `invokeWithRetry` bounded retry, then heuristic fallback. |
| Malformed model JSON/schema | Rejected; heuristic fallback for classification. |
| Fabricated evidence/URLs | Finding omitted with limitation; canonical gate rejects if it survived. |
| Diff unavailable/truncated or files truncated | No absence claims; statuses degrade to `needs_human_verification`; result `incomplete`. |
| Jira/Confluence/bug retrieval gap | Developer 1 limitation preserved in result; other sources still analysed. |
| Empty context/no requirements | Valid `incomplete` result with explanatory limitations; resolver still returns context. |
| PR itself unreadable | Developer 1 resolver returns typed `ResolverError` (existing behaviour). |

## 8. Known limitations

- Heuristic matching is keyword/path based; it can miss semantic implementations and can create low-confidence verification questions. It is a reviewer aid, never an approval/rejection/merge decision.
- Jira/Confluence ranking for the prompt is primarily Developer 1 retrieval ordering/bounds; Developer 2 ranking utilities are not a separate live re-ranking pass in `runAnalysis`.
- Historical-bug heuristic findings are raised for closed supplied/matched bugs; open bugs are prompt/context evidence for a live model but do not by themselves create heuristic findings.
- Frontend analysis rendering is Developer 3 work still outstanding (§3).
- Live Atlassian tenant and live model provider remain unverified (§0, §5).

## 9. Outstanding dependencies

**Developer 1:** live-tenant verification checklist; choose/configure/inject the server-side model provider and Forge egress (§5); coordinate any future shared-contract change (for example bootstrap `analysis: 'not-run'`) before changing it.

**Developer 3:** invoke `analyzePullRequest`; render partial/incomplete analyses, requirement `status`/`statusExplanation`, findings with evidence/source links, and limitations; offer the manual Jira selection flow using `searchJiraIssues` where limitations suggest it.

**Developer 2:** engine code, tests, and this handoff. No further engine rewrite is needed for live-provider injection behind `AIProvider`.

## 10. Integration testing instructions

Run from repo root on `Pako-S`:

```bash
npm test                  # unit + integration (mocked providers/adapters; no secrets)
npm run lint
npm run typecheck
npm run build
npm run test:integration  # resolver-service integration suite
```

Scenario coverage in `tests/unit/ai-engine.test.ts`, `tests/unit/validate.test.ts`, and `tests/integration/resolver-service.test.ts` includes: supported requirement; potential gap; lockout-style `needs_human_verification`; unrelated requirement (`not_applicable`, including empty `issueKeyCandidates` with retrieved Jira); relevant historical bug from supplied `PrContext`; missing Confluence limitation; truncated diff; truncated changed files; empty Jira/no-requirements context; provider timeout/retry; malformed and fabricated-evidence model output; oversized context canonical gating; resolver `analyzePullRequest` happy path returning validated incomplete analysis under limited fake context.
