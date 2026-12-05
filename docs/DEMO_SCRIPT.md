# Demo script

This is a target demo script. Do not record it until every described capability has passed the judge setup check. The initial foundation supports only the opening/card-shell portion.

## Two-and-a-half-minute target

### 0:00–0:20 — Problem and opening

Open a Bitbucket pull request. Say: “Reviewers often need to leave the PR to find the requirement, design decision, and previous failures. PR Context Companion keeps the review context visible, without making the decision for you.” Show the right-sidebar card and the current PR identifier.

### 0:20–0:55 — Source-backed context

Show the changed-file/diff summary. Open the linked Jira issue and point to an acceptance criterion. Open only the Confluence page actually returned by the app. Clearly state any unavailable source as a limitation.

### 0:55–1:35 — Analysis

Show a finding with severity, confidence, evidence snippets, and links back to Bitbucket/Jira/Confluence. Read the reviewer question, not an instruction to merge or reject. Demonstrate an incomplete-diff case if possible: “The companion cannot verify this criterion because the diff is incomplete.”

### 1:35–2:05 — Trust and safety

Show source links and limitations. Say: “Every claim is tied to source evidence. When context is weak, it asks a question instead of inventing a finding. It never approves, rejects, merges, or edits code.”

### 2:05–2:30 — Close

Summarise the value: “The reviewer stays in Bitbucket but retains the requirement and design context needed for an informed decision.” Show the README and judge setup guide as the reproducibility hand-off.

## Recording checklist

- Use approved demo data only; blur or remove credentials, tokens, and customer content.
- Record the actual deployed Forge card, not a plain Vite page pretending to be Bitbucket.
- Ensure every shown Jira/Confluence card and finding is real data from the deployed build.
- Prepare a fallback PR with stable fixtures and an unavailable-diff example.
- Include one sentence about Forge, read-only permissions, and human review.
