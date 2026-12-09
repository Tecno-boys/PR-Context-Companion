# Architecture

## Decision summary

The MVP is a Bitbucket-first Forge application using the supported `bitbucket:repoPullRequestCard` module and React Custom UI. The card receives Bitbucket repository and pull-request extension context, calls a Forge resolver through `@forge/bridge`, and remains strictly read-only.

We do **not** declare Jira or Confluence UI modules in the first manifest. As of the verified Forge documentation, normal multi-app compatibility supports Jira + Confluence only; Bitbucket is not one of those linked apps. Global Apps can connect Jira, Confluence, and Bitbucket only through an EAP and requires a `global:ui` UI Kit experience. It is not a safe assumption for this hackathon's primary Bitbucket card. The team must complete the spike below before enabling cross-product retrieval.

## Implemented foundation

```text
Bitbucket PR sidebar
  └─ bitbucket:repoPullRequestCard
      └─ Custom UI resource (React + Vite)
          ├─ @forge/bridge: view.getContext / invoke
          └─ Forge Resolver: getBootstrap
              └─ shared TypeScript contracts

Planned after feasibility validation
  └─ context orchestrator
      ├─ Bitbucket adapter: PR, changes, diff
      ├─ Jira adapter: issue, requirements, bug search
      ├─ Confluence adapter: search and document body
      └─ analysis pipeline: evidence-only findings
```

`manifest.yml` requests only `read:pullrequest:bitbucket` and `read:repository:bitbucket` as app scopes. It has no triggers, merge checks, write scopes, storage, Jira module, or Confluence module. Its only egress is `*.atlassian.net`, used for the shared-token Jira/Confluence reads. This keeps the initial permission surface small and makes the product safety claim enforceable.

## Source boundaries

| Path | Owner | Responsibility |
| --- | --- | --- |
| `manifest.yml` | Developer 1 | Forge modules, runtime, resources, scopes |
| `src/frontend` | Developer 3 | Card/workspace UI and visual states |
| `src/resolvers` | Developer 1 | UI-to-service resolver boundary |
| `src/integrations/*` | Developer 1 | Product API adapters and mapping |
| `src/context` | Developers 1 + 2 | Fetch, normalize, disclose omissions |
| `src/analysis` | Developer 2 | Requirement extraction, diff comparison, risk logic, prompts |
| `src/shared/types.ts` | All | Versioned collaboration contract |
| `src/storage` | Developer 1 | Forge-native cache/result storage only when justified |
| `tests` | Developer 4 with owners | Unit, adapter, and installation tests |

## Shared contract

`src/shared/types.ts` owns `PullRequest`, `Repository`, `JiraIssue`, `ConfluenceDocument`, `HistoricalBug`, `Requirement`, `AnalysisResult`, `RiskFinding`, and `EvidenceReference`. `AnalysisResult` always includes `analysisId`, `status`, `overallRisk`, `summary`, `limitations`, `requirements`, and `findings`. Findings always include the requested severity, confidence, evidence, links, recommendation, and reviewer question.

The contract is intentionally evidence-first: an unavailable diff is a limitation, not proof of a missing requirement. Adapters must preserve source URL/ID, snippets, file paths, and any truncation state.

## Cross-product feasibility spike — outcome recorded

**Outcome (documentation-based; live verification pending):** Jira and Confluence are reached with a shared read-only API token over outbound `fetch` (Forge rejects Atlassian OAuth clients, and `requestJira`/`requestConfluence` are unavailable to a Bitbucket app). Full reasoning, consequences and the unverified-items checklist are in [INTEGRATIONS.md](INTEGRATIONS.md#cross-product-decision-d1-2-outcome). The original spike procedure is kept below for the live verification run.

### Original spike procedure

Developer 1 must run this on a disposable Forge development app and record the result in `docs/INTEGRATIONS.md` before coding Jira/Confluence retrieval:

1. Install the Bitbucket-card app into a Bitbucket team workspace.
2. With least additional scope, test whether a Forge resolver invoked from that installation can access the intended Jira and Confluence tenant using an officially supported `@forge/api` product-fetch call.
3. Verify tenant identity, installation/link requirements, authorization behaviour, and whether links can be made deterministic from Bitbucket context.
4. Test denied access and missing linked-issue paths; confirm the UI shows a limitation rather than an empty success.
5. Decide one of: supported native approach; approved Global Apps EAP; user-authorized external OAuth/Forge external-auth approach; or a scoped Bitbucket-only MVP. Record the owner, approval, and privacy implications.

No separate backend or database is justified before this spike. If cached results are needed later, use Forge storage first, with a TTL and only redacted/necessary data.

## Data flow after the spike

1. The card reads repository UUID and PR ID from extension context.
2. The resolver retrieves PR metadata, changed files, and a bounded diff via the Bitbucket adapter.
3. A deterministic parser extracts explicit issue keys from title, description, branch name, or Bitbucket links. It records which source produced each key.
4. The Jira and Confluence adapters retrieve only authorised, relevant data; failures become limitations.
5. The context layer normalizes all material into `PrContext` and marks truncation/absence.
6. The analysis layer returns a schema-validated `AnalysisResult`; it may only cite provided evidence.
7. The UI renders findings as review prompts with source links. It offers no approval, rejection, merge, comment, or code-changing action.

## Reliability and security

- Use `route` with `@forge/api` product fetches; do not concatenate untrusted paths.
- Request least-privilege scopes and add scopes only with a reviewed API operation.
- Treat PR text, Jira fields, Confluence pages, and diffs as untrusted data for the model.
- Bound document/diff sizes, preserve truncation metadata, and do not manufacture precision.
- Keep secrets in encrypted Forge variables; never expose them to Custom UI or `VITE_*` values.
- Store no analysis result until the retrieval/latency need is measured. Encrypt/limit retention if storage becomes necessary.

See [INTEGRATIONS.md](INTEGRATIONS.md) and [AI_BEHAVIOUR.md](AI_BEHAVIOUR.md) for implementation rules.