# Integrations and Forge capability validation

## Verified Forge capabilities

| Capability | Decision | Evidence |
| --- | --- | --- |
| Bitbucket PR surface | Use `bitbucket:repoPullRequestCard` | The module is supported and supplies repository UUID and PR ID extension context. |
| UI | Use Custom UI with a resolver | Supported by the card module; the resource is a Vite-built React bundle. |
| Bitbucket reads | Plan `@forge/api` `requestBitbucket` calls | Forge supports Bitbucket Cloud REST calls. The manifest requests `read:pullrequest:bitbucket` and `read:repository:bitbucket`. |
| Jira/Confluence reads | Interface only pending spike | Product fetch APIs exist, but normal multi-app linking currently supports only Jira + Confluence, not Bitbucket. |
| PR events | Deferred | Forge supports Bitbucket pull-request triggers, but the initial MVP retrieves on demand and avoids background analysis. |
| Mutating PR actions / merge checks | Explicitly excluded | The product assists reviewers and has no write scopes or merge-check module. |

Sources: [Bitbucket PR card](https://developer.atlassian.com/platform/forge/manifest-reference/modules/bitbucket-repository-pull-request-card/), [product REST APIs](https://developer.atlassian.com/platform/forge/apis-reference/product-rest-api-reference/), [Bitbucket scopes](https://developer.atlassian.com/cloud/bitbucket/rest/), and [app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/).

## Bitbucket — initial implementation target

Developer 1 implements the adapter in `src/integrations/bitbucket/bitbucket.ts` with `api.asApp().requestBitbucket(route`...`)`. Inputs are the repository UUID and PR ID provided by the card; outputs map into `PullRequest`, `Repository`, changed-file metadata, and a bounded diff.

Planned read-only calls must be checked against the Bitbucket REST documentation for Forge availability and exact scope before code lands:

- pull-request metadata;
- changed files / diffstat;
- diff, with size and pagination limits;
- repository metadata.

On a `401`, `403`, `404`, rate limit, unavailable diff, or truncation, return a typed limitation. Never replace it with a fake PR or a conclusion that an implementation is missing.

## Jira — planned contract, not connected

`src/integrations/jira/jira.ts` defines the expected interface for issue retrieval, requirements, and historical-bug search. Candidate classic scope is `read:jira-work`, but it is not in the initial manifest because connection/install semantics from the Bitbucket-first app have not been proven.

The eventual adapter must:

1. Obtain only explicitly linked issue keys from traceable PR metadata.
2. Fetch only fields needed for summary, description, status, acceptance criteria, and links.
3. Search historical bugs with a documented, bounded query strategy.
4. Preserve browse permission failures and ambiguity as limitations.

## Confluence — planned contract, not connected

`src/integrations/confluence/confluence.ts` defines the page/document interface. `read:confluence-content.all` is a candidate classic scope, to be added only after the same cross-product spike confirms a supported installation and tenant path.

Search ranking must favour directly linked pages, issue links, stable labels, space allow-lists, and explicit project terminology. Do not scrape arbitrary pages or treat a semantic match as an authoritative requirement.

## Required manual team setup

1. Each developer installs Node 24 and Forge CLI 16+.
2. The Forge owner creates an API-scoped Atlassian token and runs `forge login`; never commit the token.
3. The owner runs `forge register "PR Context Companion"`, reviews the app ARI change, deploys development, and interactively installs into a **Bitbucket team workspace**.
4. Developer 1 creates fixtures: a PR with a linked Jira key, a Jira issue with acceptance criteria, relevant Confluence pages, and a known historical bug.
5. Complete the feasibility spike in [ARCHITECTURE.md](ARCHITECTURE.md) before adding cross-product scopes, egress, a database, or an AI provider.

## Status ledger

| Integration | Current status | Claim we can make now |
| --- | --- | --- |
| Bitbucket card | Implemented scaffold | The UI can receive card context through Forge once registered and installed. |
| Bitbucket REST retrieval | Contract only | No live request has been run in this repository. |
| Jira | Contract only | No Jira request, linked issue, or requirements have been retrieved. |
| Confluence | Contract only | No document has been searched or shown. |
| Historical bugs | Contract only | No similarity or ranking is implemented. |
| AI | Contracts and safety prompt only | No model call or finding is produced. |
