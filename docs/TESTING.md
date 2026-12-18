# Testing strategy

## Quality gates

Run these from a Node 24 environment before opening a pull request:

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run test:integration` runs adapter and orchestration tests against fabricated transports (`tests/helpers/fakes.ts`): they prove mapping, pagination, truncation and failure handling, **not** that live Atlassian APIs behave as documented. `npm run test:e2e` still has no tests. Live verification is the checklist in docs/INTEGRATIONS.md.

## Test layers

| Layer | Owner | Target | Examples |
| --- | --- | --- | --- |
| Unit | Feature owner | Pure functions and mapping | requirement extraction, diff parser, finding builder, schema guards |
| Contract | All | `src/shared/types.ts` and resolver payloads | complete `AnalysisResult`, source/evidence fields, failure shapes |
| Adapter integration | Developer 1 | Product adapter with controlled fixtures | pagination, permission denied, unavailable diff, field mapping |
| AI evaluation | Developer 2 | Evidence policy | no-evidence, truncation, injection, false positive fixtures |
| UI | Developer 3 | Loading, empty, partial, error, evidence states | no linked issue, no doc, incomplete analysis |
| Forge smoke / E2E | Developer 4 | Installed Bitbucket card | card appears, context IDs arrive, read-only behaviour |

## Required cases before feature freeze

- PR with a clear linked Jira issue and available diff.
- PR with no linked issue: limitation, not an error or invented key.
- Diff unavailable, truncated, or binary: analysis is incomplete.
- Jira/Confluence permission denial: clear, non-sensitive limitation.
- Unrelated document / historical bug: no asserted relationship without evidence.
- Model output missing evidence or malformed fields: rejected and surfaced safely.
- Prompt-injection text inside a PR or page: ignored as data.
- UI works in narrow Bitbucket card width and does not expose a merge action.

## Forge installation smoke test

Requires a registered app, a deployed development environment, and a Bitbucket team workspace:

1. Start Vite with `npm run dev`.
2. In another terminal run `forge tunnel` as the same Atlassian user.
3. Open a test pull request and verify the card renders.
4. Confirm the card reports its PR context but performs no write action.
5. Record the Forge CLI/runtime versions and attach screenshots/logs to the pull request.

## CI

`.github/workflows/ci.yml` runs `npm ci`, lint, typecheck, unit tests, and the build on Node 24 for pushes and pull requests. An optional Forge manifest job is skipped until GitHub repository variable `FORGE_APP_ID` and repository secrets `FORGE_EMAIL` and `FORGE_API_TOKEN` are set. Add them under **Settings → Secrets and variables → Actions**. The ARI is an identifier, not a secret. That job replaces the all-zero sentinel only in the runner, installs Forge CLI, and runs `forge lint`; it never deploys.

If deployment automation is added later, use a separate manually approved workflow/environment and repository secrets for the Forge service-account authentication. Do not make basic CI depend on those secrets.

## Test data and privacy

Use fabricated or approved development data. Do not put customer diffs, API responses, access tokens, or model prompts containing sensitive project data into test fixtures, CI logs, screenshots, or the repository.
## Backend flow, provider and diagnostics tests

- `tests/integration/analysis-flow.test.ts` drives the real resolver service end to end with fake Bitbucket/Jira/Confluence: normalized context to engine to validated response, what the model receives (and that it receives no secrets), hostile model output, model failure fallback, the deadline handed to the provider, PR scenarios (no key, merged, many keys, huge or unavailable diff), Jira/Confluence failures, request-ID correlation and log content.
- `tests/unit/http-provider.test.ts` covers request shapes, configuration validation, generic errors that never contain the key, timeouts and deadline handling, using fake `fetch`.
- `tests/unit/diagnostics.test.ts` covers redaction and timing.
- Safeguard tests were checked by mutation: disabling every fabricated-source layer fails the hostile-model test, and disabling redaction fails the log tests.
- None of this proves a live model or live Atlassian behaves as expected.