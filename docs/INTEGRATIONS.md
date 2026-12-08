# Integrations and Forge capability validation

## Verified Forge capabilities

| Capability | Decision | Evidence |
| --- | --- | --- |
| Bitbucket PR surface | Use `bitbucket:repoPullRequestCard` | The module is supported and supplies repository UUID and PR ID extension context. |
| UI | Use Custom UI with a resolver | Supported by the card module; the resource is a Vite-built React bundle. |
| Bitbucket reads | Plan `@forge/api` `requestBitbucket` calls | Forge supports Bitbucket Cloud REST calls. The manifest requests `read:pullrequest:bitbucket` and `read:repository:bitbucket`. |
| Jira/Confluence reads | **Forge external authentication (OAuth 2.0 3LO) to `api.atlassian.com`** | `requestJira`/`requestConfluence` are not usable from a Bitbucket app. See "Cross-product decision" below. |
| PR events | Deferred | Forge supports Bitbucket pull-request triggers, but the initial MVP retrieves on demand and avoids background analysis. |
| Mutating PR actions / merge checks | Explicitly excluded | The product assists reviewers and has no write scopes or merge-check module. |

Sources: [Bitbucket PR card](https://developer.atlassian.com/platform/forge/manifest-reference/modules/bitbucket-repository-pull-request-card/), [product REST APIs](https://developer.atlassian.com/platform/forge/apis-reference/product-rest-api-reference/), [Bitbucket scopes](https://developer.atlassian.com/cloud/bitbucket/rest/), and [app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/).

## Cross-product decision (D1-2 outcome)

**Question:** can a Bitbucket-card Forge app read Jira and Confluence?

**Findings from current Forge documentation and developer-community reports:**

- Forge multi-app compatibility covers Jira + Confluence only. Bitbucket workspace scopes cannot be combined with Jira/Confluence site scopes in one manifest; deployment fails with "Workspace scopes can not be used with site scopes" (tracked by Atlassian as ECO-223).
- Therefore `api.asApp().requestJira(...)` / `requestConfluence(...)` are **not** available from this app.
- Global Apps (EAP) is UI Kit only (`global:ui`); our primary surface is a Custom UI card, so it is not a safe basis.
- Forge **external authentication** (`providers.auth` + `api.asUser().withProvider(...)`) lets any Forge app call an OAuth 2.0 API, including the Atlassian cloud gateway (`https://api.atlassian.com/ex/jira/{cloudId}/...`, `.../ex/confluence/{cloudId}/...`), on behalf of a consenting user.

**Decision:** user-authorized OAuth 2.0 (3LO) through Forge external authentication, read-only scopes. Bitbucket continues to use `requestBitbucket` with app permissions. This is the "user-authorized external OAuth" option listed in ARCHITECTURE.md.

**Consequences (record owner approval before the demo):**

- Jira/Confluence access is **per user**: each reviewer sees only what their own Atlassian account can see. This is a feature (permission-respecting) and also means a reviewer must click "Connect Atlassian" once.
- The manifest now declares egress to `https://api.atlassian.com` and `https://auth.atlassian.com`. The app is therefore not eligible for the "Runs on Atlassian" badge, and the egress must be disclosed in the submission.
- An Atlassian OAuth 2.0 (3LO) app must be created in the developer console; its client ID goes in the manifest (an identifier) and its secret is stored with `forge providers configure` (never committed).
- Site selection: if the user can reach several Atlassian sites, set `ATLASSIAN_SITE_URL` (`forge variables set`) or let the reviewer choose in the card. The adapter never guesses among several sites.

## Scopes

| Scope | Where | Why |
| --- | --- | --- |
| `read:pullrequest:bitbucket` | `permissions.scopes` | PR metadata, diffstat, diff, commits |
| `read:repository:bitbucket` | `permissions.scopes` | Repository metadata |
| `read:jira-work` | provider scopes | Issues, fields, remote links, JQL search |
| `read:confluence-content.all` | provider scopes | Page content and CQL content search |
| `search:confluence` | provider scopes | CQL search |
| `read:me` | provider scopes | Profile for the connected-accounts display |
| `offline_access` | provider scopes | Refresh tokens so users are not re-prompted constantly |

All are read-only. There are no write scopes, triggers or merge checks. Scopes can only be added to a provider by changing its `key`, so confirm this list before the first install.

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
| Atlassian not connected / token revoked | `atlassian-not-connected` / `atlassian-reauthorization-required` + `connect-atlassian`; Bitbucket context still returned |
| Several Atlassian sites | `atlassian-site-ambiguous` + `select-site` |
| Jira 404 / 403 | `issue-not-found-or-no-access` / `issue-forbidden` |
| Confluence/Jira search denied, rate limited, timed out | per-source limitation; other sources unaffected |
| Diff failed, empty, binary-only, truncated | `diff-unavailable` / `diff-binary-only` / `diff-truncated`; `diffAvailable`/`diffTruncated` set |
| Nothing found | `no-confluence-documents`, `no-historical-bugs`: "none found by this strategy", not "none exist" |

## Resolver contract

All resolvers are read-only. Except `getBootstrap`, they return `ResolverResult<T>` (`{ ok: true, data }` or `{ ok: false, error: { code, message, retryable } }`).

| Resolver | Payload | Returns |
| --- | --- | --- |
| `getBootstrap` | — | `AppBootstrap` (raw, unchanged shape) |
| `getAtlassianStatus` | `{ siteId? }` | `AtlassianConnectionStatus` |
| `connectAtlassian` | `{ siteId? }` | Starts consent, then `AtlassianConnectionStatus` |
| `getPrContext` | `{ manualIssueKeys?, siteId? }` | `PrContext` (with `limitations`, `issueKeyCandidates`) |
| `searchJiraIssues` | `{ query, siteId? }` | `JiraIssueSuggestion[]` |
| `analyzePullRequest` | `{ manualIssueKeys?, siteId? }` | `PrAnalysisResponse` = `{ context, analysis }` |

`analyzePullRequest` runs the current analysis scaffold, validates its output with `src/analysis/validate.ts` (schema plus evidence-only policy: cited URLs/IDs/files must exist in the retrieved context; no `missing-implementation` claims when the diff is unavailable or truncated), then forces `status: incomplete` and surfaces limitations whenever source material is missing. Developer 2 replaces the `runAnalysis` call; the validation gate stays.

## Required manual team setup

1. Each developer installs Node 24 and Forge CLI 16+.
2. The Forge owner runs `forge login`, `forge register "PR Context Companion"`, and reviews the app ARI change.
3. Create an **OAuth 2.0 (3LO) app** at developer.atlassian.com → Console, add the read scopes above, and note the client ID and secret.
4. Put the client ID in `manifest.yml` (`providers.auth[0].clientId`).
5. Run `forge deploy`, then `forge providers configure atlassian`; follow the prompts, register the redirect URI the CLI prints in the OAuth app, and set the client secret there.
6. Optional: `forge variables set ATLASSIAN_SITE_URL https://your-site.atlassian.net`.
7. `forge install` into a Bitbucket **team workspace** (not a personal workspace).
8. Create fixtures: a PR whose title/branch has a Jira key, an issue with acceptance criteria, a Confluence page linked from that issue, and a known historical bug.

## Unverified until run against a live tenant

No live Atlassian request has been made from this repository; adapters are verified against fakes of documented response shapes. Check these first:

1. The Atlassian token endpoint accepts Forge's default token-exchange request (if not, add `exchange.overrides` for a JSON body).
2. The consent flow completes from a Bitbucket card and `hasCredentials()` returns true afterwards.
3. `requestBitbucket` follows the diff endpoint's redirect.
4. `context.workspaceId` is present in the resolver context on the PR card.
5. The listed scopes are sufficient for CQL content search and the `/rest/api/3/search/jql` endpoint.
6. `forge lint` accepts the `providers`, `remotes` and `external.fetch.backend` sections.

## Status ledger

| Integration | Current status | Claim we can make now |
| --- | --- | --- |
| Bitbucket card | Implemented | The UI can receive card context through Forge once registered and installed. |
| Bitbucket REST retrieval | Implemented; tested with fakes | Adapter code and failure handling exist; no live request has been run. |
| Jira | Implemented; tested with fakes | Issue, acceptance criteria, links and manual search implemented; not yet run against a tenant. |
| Confluence | Implemented; tested with fakes | Linked/mentioning/keyword retrieval implemented; not yet run against a tenant. |
| Historical bugs | Implemented (baseline ranking) | Explainable term/component/label matching; refinement is D2-4. |
| AI | Contracts, safety prompt, output validator | No model call is made; scaffold analysis only. |