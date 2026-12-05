# Team tasks and hand-offs

**Deadline:** 22 December 2026, 22:00 CAT.  
**Rule:** no major features after 17 December; from then on, fix, verify, document, and submit.

## Shared branch workflow

`main` is release-only. `develop` integrates approved work. Create focused branches such as `feature/forge-foundation`, `feature/atlassian-integrations`, `feature/ai-context-engine`, `feature/requirement-analysis`, `feature/pr-workspace`, `feature/findings-ui`, `feature/ci-testing`, and `feature/submission-docs`. Every merge uses a pull request with green CI, a clear test note, and no secrets. Do not force-push shared branches.

## Developer 1 — Forge Backend and Atlassian Integrations

**Responsibilities:** Forge foundation/manifest, Bitbucket/Jira/Confluence adapters, normalization, resolver contracts, error handling, and adapter integration tests.

| Task | Deliverable | Dependency | Due |
| --- | --- | --- | --- |
| D1-1 | Register development app; verify card manifest/resource/extension context | Forge account + Bitbucket team workspace | 5 Dec |
| D1-2 | Cross-product feasibility spike and written decision | Jira/Confluence test tenant | 6 Dec |
| D1-3 | Bitbucket PR, files, diff adapter with pagination/truncation/permission handling | D1-1 | 9 Dec |
| D1-4 | Jira and Confluence adapters only for the chosen supported path | D1-2 | 10 Dec |
| D1-5 | Deterministic link discovery and `PrContext` normalizer | D1-3/4, shared types | 11 Dec |
| D1-6 | Resolver service contracts, typed failures, integration fixtures/tests | D1-5, Developer 4 test harness | 12 Dec |

**Definition of done:** resolver exposes only documented read behaviour; API calls use least scopes and safe routes; source IDs/URLs and truncation propagate; no fake fallback data; `npm run typecheck`, adapter tests, and Forge smoke check pass. Hand off stable fixtures and examples to Developers 2 and 3.

## Developer 2 — AI and Context Intelligence

**Responsibilities:** context retrieval/ranking policy, requirement extraction, requirement-to-code analysis, historical-bug matching, classification, prompt safety, output validation, and evaluation.

| Task | Deliverable | Dependency | Due |
| --- | --- | --- | --- |
| D2-1 | Requirement provenance/ranking design and fixture set | Shared contracts | 6 Dec |
| D2-2 | Deterministic extraction and diff parsing improvements | D1-3 fixtures | 9 Dec |
| D2-3 | Evidence-only analysis/output schema validator | D1-5 | 11 Dec |
| D2-4 | Historical bug ranking with explainable match reasons | Jira path selected by D1-2 | 12 Dec |
| D2-5 | Prompt-injection controls and no-evidence/incomplete evaluation suite | D2-3 | 15 Dec |

**Definition of done:** every finding maps to input evidence; incomplete source material prevents absence claims; model/provider output is schema-validated; prompt data cannot alter instructions; documented fixtures demonstrate both true risks and false-positive resistance. Hand off response fixtures and loading/error rules to Developer 3.

## Developer 3 — Frontend and Product UX

**Responsibilities:** Forge UI, PR workspace, Jira/Confluence/historical-bug panels, analysis dashboard, findings/evidence interactions, filters, responsive design, and UI states.

| Task | Deliverable | Dependency | Due |
| --- | --- | --- | --- |
| D3-1 | Card shell, design tokens, extension-context state, narrow-width layout | D1-1 | 5 Dec |
| D3-2 | PR/diff and source-context panels using fixtures | Shared contracts, D1-3 | 9 Dec |
| D3-3 | Findings dashboard with evidence/source links, filters, and reviewer questions | D2-3 | 12 Dec |
| D3-4 | Empty, denied, incomplete, loading, and error states | D1/D2 failures | 15 Dec |
| D3-5 | Accessibility/responsive pass and demo-ready styling | D3-4 | 17 Dec |

**Definition of done:** no state implies data was retrieved when it was not; evidence and limitations are visible; links preserve source identity; UI makes no merge decision; it works in the Bitbucket card width and passes agreed accessibility checks. Hand off screenshots and scripted paths to Developer 4.

## Developer 4 — DevOps, QA, Security and Submission

**Responsibilities:** Git workflow, GitHub Actions, test framework, integration/E2E setup, security review, deployment/installation verification, judge docs, demo video, and Devpost checklist.

| Task | Deliverable | Dependency | Due |
| --- | --- | --- | --- |
| D4-1 | Branch protection guidance, CI, Node/tooling reproducibility | Foundation | 5 Dec |
| D4-2 | Test matrix, fixtures policy, integration/E2E harness skeleton | D1-1 | 9 Dec |
| D4-3 | Scope/egress/storage/secrets review and CI hardening | D1-2, D2-3 | 12 Dec |
| D4-4 | Deploy/install verification plus clean judge simulation | D1/D3 integrated build | 18–19 Dec |
| D4-5 | README, judge setup, demo video, screenshots, Devpost checklist | Release candidate | 20–21 Dec |

**Definition of done:** CI is green and does not require absent secrets; installation is repeatable from a clean clone; no credentials or sensitive fixtures are committed; deployment evidence is recorded; demo/submission materials describe actual behaviour; the project is submitted by 21 Dec.

## Milestone ownership

| Milestone | Accountable | Acceptance evidence |
| --- | --- | --- |
| 3 Dec architecture/contracts | D1 + D4 | reviewed manifest, docs, shared types |
| 4–5 Dec foundation | D1 + D3 + D4 | installed card shell, green CI |
| 6–9 Dec retrieval/intelligence/UI | D1 + D2 + D3 | feasibility decision and fixture walkthrough |
| 10–12 Dec end-to-end | All | real test PR with source links and limitations |
| 13–15 Dec quality | D2 + D3 + D4 | evaluation, UX, security reports |
| 16–17 Dec freeze | All | tagged release candidate |
| 18–22 Dec release/submission | D4, supported by all | clean install, video, submitted entry |
