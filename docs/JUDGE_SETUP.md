# Judge setup and verification

## What is available in this foundation

- A Forge manifest for a Bitbucket pull-request sidebar card.
- React Custom UI shell and a resolver that exposes only card extension metadata.
- Typed integration/analysis contracts, unit tests, and CI.
- Bitbucket, Jira, Confluence retrieval adapters, issue-key discovery, context normalization, historical-bug matching, and the AI analysis engine are implemented and tested against fakes; live tenant verification is pending (see docs/INTEGRATIONS.md checklist).

This document must be updated before submission so it only describes features that are genuinely deployed.

## Prerequisites

1. Node.js 24 and npm 10+.
2. Forge CLI 16+ (`npm install -g @forge/cli@latest`).
3. An Atlassian account with an API-scoped token for `forge login`.
4. A Bitbucket **team workspace** with a test repository and pull request.
5. Repository access and a clone of this project.

## Initial installation

```bash
git clone https://github.com/Tecno-boys/PR-Context-Companion.git
cd PR-Context-Companion
npm ci
npm run lint && npm run typecheck && npm test && npm run build
forge login
forge register "PR Context Companion"
forge deploy --environment development
forge install
```

Follow the Forge CLI's interactive Bitbucket workspace prompts. `forge register` changes `manifest.yml` to the owner team's real app ARI; reviewers should inspect that change. No `.env` credentials are needed for the initial card.

## Verify the shell

1. Open the chosen Bitbucket repository and a pull request.
2. Look for **PR Context Companion** in the PR right sidebar.
3. Confirm it says the card is connected to the displayed PR ID.
4. Confirm the card offers no approve, decline, merge, edit, or comment action.
5. If using a tunnel, run `npm run dev` and `forge tunnel` as the same Forge user, then refresh the PR.

## Known initial limitations

- The all-zero app ARI in a fresh clone must be replaced through Forge registration.
- Forge uses supported Node 22/24; Node 26 is not supported by the installed CLI.
- The Atlassian retrieval adapters (Bitbucket, Jira, Confluence), historical-bug matching, and AI analysis engine are implemented and tested against fakes; live tenant verification is pending (see docs/INTEGRATIONS.md checklist).
- The interface shell is a foundation; live retrieval and model findings require Forge deployment and workspace installation.

## Troubleshooting

- **Card missing:** check deployment/install target, workspace type, app permissions, and manifest propagation time.
- **Context unavailable:** expected in plain Vite preview; open the card in Bitbucket.
- **Login/deploy error:** use `forge logout`, log in with the correct Atlassian account/token, and check developer-space ownership.
- **Permission failure:** inspect `forge logs --environment development`; do not broaden scopes until the failing operation and exact required scope are documented.
