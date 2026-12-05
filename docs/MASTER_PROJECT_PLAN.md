# Master Project Plan — PR Context Companion

**Competition:** Atlassian Codegeist 2026 · Apps for Software Teams  
**Tagline:** Every pull request deserves context.  
**Submission deadline:** 22 December 2026, 22:00 CAT (Botswana)

## 1. Product and problem

PR Context Companion is a Forge-based, read-only companion for Bitbucket pull-request review. It reduces the manual hunt for intent and risk by bringing together PR metadata and diffs, an explicitly linked Jira issue and acceptance criteria, selected Confluence design documentation, and relevant historical bugs. It then presents conservative, evidence-backed reviewer prompts.

The problem is not that reviewers lack an AI opinion. It is that the intent of a change is distributed across tools, so a reviewer may overlook a requirement or regression clue. The product's job is to organize evidence and expose uncertainty; a human decides what to do.

## 2. Core user journey

1. A reviewer opens a pull request in Bitbucket and sees the companion card.
2. The app retrieves PR metadata, changed files, and a bounded available diff.
3. It identifies explicit linked Jira keys, fetches authorised requirements/acceptance criteria, and records sources.
4. It finds constrained, relevant Confluence documentation and historical bugs.
5. It compares supplied requirement evidence to supplied code-change evidence.
6. It returns an `AnalysisResult` with severity, confidence, limitations, source links, recommendation, and reviewer question.
7. The reviewer opens source links and makes the review decision. The app never approves, rejects, merges, comments, or modifies code.

If a diff, source, permission, or link is missing, the journey stops at a clear limitation. It must not turn absence into a defect claim.

## 3. Architecture and capability constraint

The primary surface is Forge's supported `bitbucket:repoPullRequestCard`, built with React Custom UI, a Forge resolver, and shared TypeScript contracts. Forge's Node.js 24 runtime hosts backend functions. See [ARCHITECTURE.md](ARCHITECTURE.md).

There is an important verified constraint: normal Forge multi-app compatibility currently supports Jira + Confluence, but not Bitbucket. Global Apps can offer connections under EAP conditions. Consequently, the team will not pretend all three products are already connected. Developer 1 must complete and document the cross-product feasibility spike before Jira/Confluence API code, scopes, or data claims are accepted. No separate backend or database is introduced until Forge-native options demonstrably cannot satisfy the selected supported path.

## 4. MVP, deferred scope, and deliverables

| MVP by feature freeze | Deferred unless MVP is stable |
| --- | --- |
| Installed Bitbucket PR card, on-demand read-only retrieval | Background PR triggers and scheduled pre-analysis |
| Explicit Jira-link discovery and requirements | Automatic comments, merge checks, approvals, or any write action |
| Constrained document/bug retrieval following the feasibility decision | Cross-tenant/global product experience without approved path |
| Evidence-backed, schema-validated findings and limitations | Organization-wide semantic index or separate database |
| Responsive UI, tests, reproducible judge setup, demo | Broad analytics and long-term reporting |

Submission deliverables: public/accessible code repository, deployed demo as competition rules require, README, judge setup, architecture/integration/AI/testing documentation, a short demo video, submission copy/screenshots, and evidence that the app is Forge-based and integrates with Atlassian capability.

## 5. Team allocation

| Developer | Primary outcome | Shared hand-off |
| --- | --- | --- |
| 1 — Forge Backend & Integrations | Secure Forge modules, adapters, normalized source context | Stable resolver/adapter contracts and fixtures |
| 2 — AI & Context Intelligence | Conservative requirement-to-code analysis | Schema-validated findings with evaluation evidence |
| 3 — Frontend & Product UX | Useful PR workspace and evidence interaction | Accessible loading/empty/error/partial states |
| 4 — DevOps, QA, Security & Submission | Reliable workflow, test proof, and judge experience | CI, release verification, demo/submission material |

Detailed tickets, dependencies, definitions of done, and deadlines are in [TEAM_TASKS.md](TEAM_TASKS.md).

## 6. Shared engineering rules

- Treat `src/shared/types.ts` as a reviewed API. Make additive/backwards-compatible changes where possible and update fixtures in the same pull request.
- No feature work directly on `main`; branch from `develop`, open a PR, pass CI, and request review.
- Keep commits small and descriptive. Never commit secrets, private diffs, generated output, or Forge login state.
- Never force-push, rewrite remote history, or bypass branch protection.
- Feature behaviour must be documented as implemented, planned, or blocked—not implied by a design mockup.
- Any new scope, egress permission, storage, provider, or data retention requires Developer 4 security review and documented rationale.

## 7. Test strategy

Unit and contract tests protect parsers, mapping, response schema, and evidence policy. Adapter tests use controlled fixtures and expected failure cases. Developer 2 owns a small evaluation suite with incomplete evidence and prompt-injection cases. Developer 4 owns Forge installation smoke tests and clean judge simulation. Quality commands are `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`; see [TESTING.md](TESTING.md).

## 8. Timeline

| Dates | Milestone / exit criterion |
| --- | --- |
| **3 Dec** | Repository audit, Forge capability validation, architecture decision, shared contracts, master plan. |
| **4–5 Dec** | Forge foundation: registered dev app, manifest/card shell, resolver, CI, product fixture plan. |
| **6–9 Dec** | Bitbucket read path plus feasibility spike; initial UI and analysis pipeline behind fixtures. |
| **10–12 Dec** | End-to-end integration on a real test PR, authoritative source links, failure states. |
| **13–15 Dec** | AI quality/evaluation, reliability, UX/accessibility, security review. |
| **16–17 Dec** | Feature freeze and release candidate. Only defects, docs, and release work after this point. |
| **18–19 Dec** | Clean install, judge simulation, demo recording, submission dry run. |
| **20 Dec** | Final release candidate and evidence archive. |
| **21 Dec** | Target submission and public demo. |
| **22 Dec, 22:00 CAT** | Deadline buffer; no major feature work. |

## 9. Risks and decision gates

| Risk | Owner | Mitigation / decision date |
| --- | --- | --- |
| Bitbucket/Jira/Confluence linking is not native in the selected Forge model | Developer 1 | Complete feasibility spike by 6 Dec; scope to supported path if it fails. |
| AI invents requirements or overstates absence | Developer 2 | Evidence validator, incomplete status, evaluation fixtures by 15 Dec. |
| Real test data/permissions unavailable | Developers 1 + 4 | Create demo fixtures and run installation check by 9 Dec. |
| UI is polished but hides uncertainty | Developer 3 | Make limitations and evidence first-class UI states. |
| Submission regression | Developer 4 | Freeze 17 Dec, clean install 18–19 Dec, submit on 21 Dec. |

## 10. Release acceptance criteria

The submission is ready only when a clean environment can install the documented dependency versions; the Forge app manifests and deploys; a Bitbucket PR surface loads; demonstrated integrations are actually authorised and source-linked; missing context is disclosed; findings meet the schema/evidence policy; no write actions exist; CI is green; and the README, judge guide, demo, and submission artefacts match the deployed product.
