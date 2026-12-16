# PR Context Companion

> Every pull request deserves context.

PR Context Companion is a read-only Atlassian Forge app for Bitbucket pull-request review. It gives a reviewer one place to inspect the PR, linked Jira requirements, relevant Confluence material, historical bugs, and evidence-backed risk findings. It assists a human reviewer; it never approves, rejects, merges, or changes code.

This repository is the Codegeist 2026 foundation. The Bitbucket card, Custom UI shell, resolver boundary, TypeScript contracts, tests, CI, and planning documents are implemented. Bitbucket, Jira and Confluence retrieval adapters, issue-key discovery, context normalization and AI-output validation are implemented and unit/integration tested against fakes; they have **not yet been run against a live tenant** (see the checklist in docs/INTEGRATIONS.md). The AI analysis pipeline is implemented and validated with mocked providers; live model integration is the next integration step.

## The problem

Reviewers routinely leave Bitbucket to understand the requirement, acceptance criteria, design constraints, and previous defects behind a change. Context switching is slow and makes it easier to miss mismatches. The companion will consolidate only source-backed context and make uncertainty visible.

## MVP

- A `bitbucket:repoPullRequestCard` on the right side of a Bitbucket PR.
- Read-only PR metadata, changed files, and available diff retrieval.
- Jira issue discovery from explicit PR metadata, then requirements and acceptance criteria.
- Relevant Confluence document search and historical Jira bug matching.
- Structured findings with severity, confidence, limitations, evidence, links, and reviewer questions.
- A clear incomplete result when the diff or source context is unavailable.

See [docs/MASTER_PROJECT_PLAN.md](docs/MASTER_PROJECT_PLAN.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) for scope and the cross-product feasibility constraint.

## Stack and architecture

| Layer | Choice | Why |
| --- | --- | --- |
| Platform | Atlassian Forge, Node.js 24 runtime | Atlassian-hosted execution and app permissions |
| Primary surface | `bitbucket:repoPullRequestCard` | Supported read-only PR sidebar context |
| UI | React Custom UI + Vite | A polished, flexible PR workspace |
| Backend | Forge Resolver + `@forge/api` | A typed boundary for product calls |
| Contracts | TypeScript in `src/shared/types.ts` | One contract for all four developers |
| Tests | Vitest | Fast unit and contract tests |
| CI | GitHub Actions | Reproducible quality checks |

The current manifest requests only the least-privilege Bitbucket read scopes. Current Forge multiple-app compatibility supports Jira + Confluence, not Bitbucket, outside the Global Apps EAP. We will prove the supported cross-product access path in a dedicated spike before adding Jira/Confluence scopes or promising those integrations. Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Repository layout

```text
src/
  frontend/                 React Custom UI card
  resolvers/                Forge resolver handlers
  integrations/             Bitbucket, Jira, Confluence contracts
  context/                  Retrieval and normalization orchestration
  analysis/                 Prompt, extraction, diff, and risk modules
  storage/                  Reserved Forge-native storage boundary
  shared/                   Shared TypeScript contracts
tests/
  unit/                     Contract and analysis tests
  integration/              Adapter tests (to be added)
  e2e/                      Forge smoke tests (to be added)
docs/                       Architecture, setup, plan, tasks, and demo
static/frontend/dist/       Generated Custom UI bundle (ignored)
manifest.yml                Forge modules, resource, and permissions
```

## Prerequisites

- Node.js 24.x and npm 10+ (the project declares `>=22 <25`; Forge recommends 24).
- Git and a GitHub account with repository access.
- Forge CLI 16+ installed globally: `npm install -g @forge/cli@latest`.
- An Atlassian account, an API-scoped token for `forge login`, and a Bitbucket team workspace. Forge apps are not supported on personal Bitbucket workspaces.

The machine used to initialize this project has Node 26, which the installed Forge CLI warns is unsupported. Use Node 24 before running Forge commands, even if local Vite tests happen to work on a newer runtime.

## Install and run

```bash
git clone https://github.com/Tecno-boys/PR-Context-Companion.git
cd PR-Context-Companion
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Use `npm install` only when intentionally changing dependencies; commit the resulting `package-lock.json`.

`npm run dev` serves the UI shell locally at Vite's URL. It cannot provide Bitbucket extension context. For a Forge-connected card, use two terminals after registration and installation:

```bash
# terminal 1
npm run dev

# terminal 2
forge tunnel
```

## Forge registration, deployment, and installation

The checked-in app ID is a harmless sentinel. One team member must own the Forge app in the shared developer space:

```bash
forge login
forge register "PR Context Companion"
git diff manifest.yml              # verify the new app ARI before committing it
npm run build
forge deploy --environment development
forge install                       # follow the interactive Bitbucket workspace prompts
```

Do not use `forge create` in this clone: it would create a separate project. Never commit login credentials or API tokens. Forge product calls should use app permissions; future AI credentials belong in encrypted Forge variables, for example `forge variables set --encrypt AI_API_KEY value`.

Useful commands:

```bash
npm run forge:lint
npm run forge:deploy
forge logs --environment development
forge tunnel
```

## Environment configuration

Copy `.env.example` to `.env.local` only for safe local UI settings. It contains no credentials. Do not add `VITE_` variables for secrets: Vite exposes them to the browser. Use Forge login for developer authentication and encrypted Forge variables for server-side secrets.

## Tests and CI

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:integration
npm run test:e2e
```

The CI workflow runs dependency installation, linting, type checking, unit tests, and the Custom UI build on Node 24. Forge lint is an optional separate job that runs only after repository variable `FORGE_APP_ID` and repository secrets `FORGE_EMAIL` and `FORGE_API_TOKEN` are configured; it does not deploy. Add them in GitHub **Settings → Secrets and variables → Actions**. See [docs/TESTING.md](docs/TESTING.md).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Forge CLI warns about Node | Switch to Node 24, then reinstall dependencies if needed. |
| The card does not show | Confirm the app is deployed and installed in a Bitbucket team workspace, then wait for manifest propagation. |
| The local UI says context is unavailable | Expected outside a Forge iframe; use `forge tunnel` and open a PR. |
| Forge rejects the manifest app ID | Run `forge login` and `forge register`, then review the manifest change. |
| Jira or Confluence data is absent | The Atlassian Forge variables are missing or the API token was rejected. The card's limitations list says which; see docs/INTEGRATIONS.md. |

## Team workflow

Create features from `develop`, open pull requests, require CI, keep commits small, and never force-push shared history. The detailed allocation, dependencies, milestones, and definitions of done are in [docs/TEAM_TASKS.md](docs/TEAM_TASKS.md).

## References

- [Bitbucket pull request card module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/bitbucket-repository-pull-request-card/)
- [Forge product REST APIs](https://developer.atlassian.com/platform/forge/apis-reference/product-rest-api-reference/)
- [Forge app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/)