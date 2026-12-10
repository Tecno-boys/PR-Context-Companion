# Integrations and Forge capability validation

## Verified Forge capabilities

| Capability | Decision | Evidence |
| --- | --- | --- |
| Bitbucket PR surface | Use `bitbucket:repoPullRequestCard` | The module is supported and supplies repository UUID and PR ID extension context. |
| UI | Use Custom UI with a resolver | Supported by the card module; the resource is a Vite-built React bundle. |
| Bitbucket reads | Plan `@forge/api` `requestBitbucket` calls | Forge supports Bitbucket Cloud REST calls. The manifest requests `read:pullrequest:bitbucket` and `read:repository:bitbucket`. |
| Jira/Confluence reads | **Outbound `fetch` to the Atlassian site with a shared read-only API token** | `requestJira`/`requestConfluence` are unusable from a Bitbucket app and Forge rejects Atlassian OAuth clients in auth providers. See "Cross-product decision" below. |
| PR events | Deferred | Forge supports Bitbucket pull-request triggers, but the initial MVP retrieves on demand and avoids background analysis. |
| Mutating PR actions / merge checks | Explicitly excluded | The product assists reviewers and has no write scopes or merge-check module. |

Sources: [Bitbucket PR card](https://developer.atlassian.com/platform/forge/manifest-reference/modules/bitbucket-repository-pull-request-card/), [product REST APIs](https://developer.atlassian.com/platform/forge/apis-reference/product-rest-api-reference/), [Bitbucket scopes](https://developer.atlassian.com/cloud/bitbucket/rest/), and [app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/).

## Cross-product decision (D1-2 outcome)

**Question:** can a Bitbucket-card Forge app read Jira and Confluence?

**Findings:**

- Forge multi-app compatibility covers Jira + Confluence only. Bitbucket workspace scopes cannot be combined with Jira/Confluence site scopes in one manifest (tracked by Atlassian as ECO-223). `requestJira`/`requestConfluence` are therefore unavailable.
- Global Apps (EAP) is UI Kit only; our surface is a Custom UI card.
- Forge external authentication with an Atlassian OAuth 2.0 (3LO) app was **tried and rejected by the platform**: `forge deploy` fails with "Invalid client id ...: Atlassian credentials are not supported in auth providers."

**Decision:** a dedicated, read-only Atlassian account whose API token is stored as an encrypted Forge variable. The resolver calls the configured site (`https://<site>.atlassian.net`) over `fetch` with HTTP Basic auth. Bitbucket still uses `requestBitbucket` with app permissions. The adapters are unchanged; only the transport (`src/integrations/atlassian/token-transport.ts`) differs.

**Consequences (record owner approval before the demo, and disclose them in the submission):**

- **Shared identity, not per-user permissions.** Every reviewer sees Jira/Confluence content that the shared account can see, regardless of their own access. This weakens the "permission-respecting" goal. Mitigate by making the account a dedicated user that is read-only and limited to the demo projects/spaces. Never use a personal or admin account.
- **Classic API tokens carry the account's full permissions.** The code only issues GET requests and one read-only JQL `POST` search, but the token itself is not scoped. Role limits on the account are the real safeguard.
- **Egress:** the manifest declares `*.atlassian.net` (marked in-scope end-user data), which also makes the app ineligible for "Runs on Atlassian". The code sends credentials only to the single site in `ATLASSIAN_SITE_URL` and refuses any other host. Narrow the manifest wildcard to your exact site if you can.
- **Secrets:** the token lives only in encrypted Forge variables; it is never in the repo, UI payloads, logs or error messages.
- A per-user alternative would need a design Forge currently does not offer for Atlassian-to-Atlassian access; revisit if Atlassian adds one.

## Scopes and permissions

| Item | Where | Why |
| --- | --- | --- |
| `read:pullrequest:bitbucket` | `permissions.scopes` | PR metadata, diffstat, diff, commits |
| `read:repository:bitbucket` | `permissions.scopes` | Repository metadata |
| Egress `*.atlassian.net` | `permissions.external.fetch.backend` | Read Jira and Confluence from the configured site |
| Shared account permissions | Atlassian admin | Browse access to the relevant Jira projects and Confluence spaces; no write or admin permissions |

No Jira/Confluence Forge scopes, triggers, merge checks or write operations exist.

## Bitbucket adapter

`src/integrations/bitbucket/` (read-only):

| Operation | Endpoint | Bounds |
| --- | --- | --- |
| PR metadata | `GET /2.0/repositories/{ws}/{repo}/pullrequests/{id}` | — |
| Repository | `GET /2.0/repositories/{ws}/{repo}` | — |
| Changed files | `.../pullrequests/{id}/diffstat?pagelen=100&page=N` | 10 pages (1,000 files); truncation flagged |
| Diff | `.../pullrequests/{id}/diff` | 200,000 characters; truncation flagged; empty and binary-only detected |
| Commit messages | `.../pullrequests/{id}/commits?pagelen=50` | 1 page; used only for issue-key discovery |

Workspace, repository and PR ID come from the Forge context (`context.workspaceId`, `extension.repository.uuid`, `extension.pullRequest.id`), never from the UI payload. All paths use the `route` template.

## Jira adapter

`src/integrations/jira/` (Jira REST v3):

- Issue lookup by validated key; ADF description converted to plain text (20,000 character bound).
- **Acceptance-criteria sources**, in order: a custom field whose name matches "Acceptance Criteria" (discovered via `/rest/api/3/field`, since field IDs differ per site), then an "Acceptance Criteria" heading/section inside the description. The source is recorded in `acceptanceCriteriaSource`.
- Linked issues (`issuelinks`), parent, components, labels, exact workflow status plus a coarse enum.
- Remote links, used to find Confluence pages linked from the issue.
- Historical bugs: `POST /rest/api/3/search/jql` for `issuetype = Bug` excluding the PR's issues, scored deterministically on shared terms, components, labels and project. Every result carries `matchReasons`; bugs with no concrete match are dropped. At most 2 pages (50 candidates) are ranked, top 5 returned. Ranking refinement belongs to D2-4.
- Manual selection: `searchJiraIssues` accepts an issue key or summary text. Search terms are reduced to `[A-Za-z0-9_-]` and individually quoted to prevent JQL injection.

## Confluence adapter

`src/integrations/confluence/`:

Relevance order: (1) pages linked from the Jira issue, (2) pages that mention the issue key, (3) keyword matches. Each document carries its `relevance` so a keyword match is never presented as authoritative. At most 6 pages are returned; bodies (storage format converted to text, 6,000 character bound) are fetched for the best 3 search hits. Page IDs are extracted only from URLs on the selected site.

## Issue-key discovery

`src/context/issue-keys.ts` finds keys in the PR title, source branch, description and commit messages (first page) plus reviewer-supplied keys, recording every source. Standards-like prefixes (`UTF-8`, `SHA-256`, `RFC-…`) are excluded, and every candidate is verified against Jira. A key Jira does not recognize becomes a limitation, never a requirement.

## Failure handling

Every product failure is typed (`src/integrations/errors.ts`) and becomes either a hard `ResolverError` (only when the PR itself cannot be read) or a `ContextLimitation` with a code, severity and suggested UI action. Policy (`src/integrations/http.ts`): 8s per attempt, up to 2 retries for 429/502/503/504 honouring `Retry-After` (capped at 2s), and a 20s overall budget to stay under the 25s resolver limit. Messages never include response bodies, tokens or stack traces.

| Situation | Result |
| --- | --- |
| No key in PR metadata | `no-linked-issue` + `select-issue` action |
| Atlassian credentials missing / token rejected | `atlassian-not-connected` / `atlassian-reauthorization-required` + `configure-app` (an administrator must fix it); Bitbucket context still returned |
| Several Atlassian sites | Not applicable with a shared token (one configured site) |
| Jira 404 / 403 | `issue-not-found-or-no-access` / `issue-forbidden` |
| Confluence/Jira search denied, rate limited, timed out | per-source limitation; other sources unaffected |
| Diff failed, empty, binary-only, truncated | `diff-unavailable` / `diff-binary-only` / `diff-truncated`; `diffAvailable`/`diffTruncated` set |
| Nothing found | `no-confluence-documents`, `no-historical-bugs`: "none found by this strategy", not "none exist" |

## Resolver contract

All resolvers are read-only. Except `getBootstrap`, they return `ResolverResult<T>` (`{ ok: true, data }` or `{ ok: false, error: { code, message, retryable } }`).

| Resolver | Payload | Returns |
| --- | --- | --- |
| `getBootstrap` | — | `AppBootstrap` (raw, unchanged shape) |
| `getAtlassianStatus` | `{ siteId? }` | `AtlassianConnectionStatus` (`connected` means the app's credentials are configured) |
| `getPrContext` | `{ manualIssueKeys?, siteId? }` | `PrContext` (with `limitations`, `issueKeyCandidates`) |
| `searchJiraIssues` | `{ query, siteId? }` | `JiraIssueSuggestion[]` |
| `analyzePullRequest` | `{ manualIssueKeys?, siteId? }` | `PrAnalysisResponse` = `{ context, analysis }` |

`analyzePullRequest` runs Developer 2's `runAnalysis` pipeline (requirements from `requirementsFromIssue`, changes derived from `PrContext`, conservative requirement-status assessment, heuristic or injected-provider risk classification, evidence sanitization), validates its output with `src/analysis/validate.ts` (schema plus evidence-only policy: cited URLs/IDs/files must exist in the retrieved context; no `missing-implementation` claims when the diff is unavailable/truncated or the changed-file list is truncated), then forces `status: incomplete` and surfaces limitations whenever source material is missing. The validation gate stays at the resolver boundary. See `docs/AI_INTEGRATION_HANDOFF.md`.

## Required manual team setup

1. Each developer uses Node 24 and Forge CLI 16+.
2. The Forge owner runs `forge login`, `forge register "PR Context Companion"`, and commits the new app ID.
3. In Atlassian admin, create a **dedicated read-only user** (for example `pr-context-reader@yourteam`) with browse access only to the demo Jira projects and Confluence spaces.
4. Sign in as that user, open https://id.atlassian.com/manage-profile/security/api-tokens and create a **classic API token** (not the Forge CLI token).
5. Set the Forge variables for each environment:
   ```bash
   forge variables set ATLASSIAN_SITE_URL https://your-site.atlassian.net -e development
   forge variables set ATLASSIAN_API_EMAIL pr-context-reader@yourteam -e development
   forge variables set --encrypt ATLASSIAN_API_TOKEN -e development   # prompts for the value
   ```
6. `npm run build && forge deploy -e development`, then `forge install` into a Bitbucket **team workspace**.
7. Create fixtures: a PR whose title/branch has a Jira key, an issue with acceptance criteria, a Confluence page linked from that issue, and a known historical bug.

## Unverified until run against a live tenant

No live Atlassian request has been made from this repository; adapters are verified against fakes of documented response shapes. Check these first:

1. A classic API token with Basic auth works against `https://<site>.atlassian.net/rest/api/3/...` and `/wiki/rest/api/...` from a Forge `fetch`.
2. `forge lint` and `forge deploy` accept the `address`/`inScopeEUD` egress entry.
3. `requestBitbucket` follows the diff endpoint's redirect.
4. `context.workspaceId` is present in the resolver context on the PR card.
5. The shared account can see the demo issue and Confluence page.

## Status ledger

| Integration | Current status | Claim we can make now |
| --- | --- | --- |
| Bitbucket card | Implemented | The UI can receive card context through Forge once registered and installed. |
| Bitbucket REST retrieval | Implemented; tested with fakes | Adapter code and failure handling exist; no live request has been run. |
| Jira | Implemented; tested with fakes | Issue, acceptance criteria, links and manual search implemented; not yet run against a tenant. |
| Confluence | Implemented; tested with fakes | Linked/mentioning/keyword retrieval implemented; not yet run against a tenant. |
| Historical bugs | Implemented (baseline ranking) | Explainable term/component/label matching; refinement is D2-4. |
| AI | Developer 2 pipeline (`runAnalysis`), safety prompts, provider abstraction, canonical validator | Deterministic heuristic analysis runs through the resolver today; no live model provider is configured yet (see `docs/AI_INTEGRATION_HANDOFF.md` §5). |