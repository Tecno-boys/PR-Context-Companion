/**
 * AI analysis prompt templates and management.
 *
 * Centralizes all LLM prompts to make them reviewable, testable, and
 * versionable. Uses structured output contracts defined in shared types.
 */
import type { Requirement, PrContext } from '../shared/types';
import type { CodeChange } from './diff-analysis';

// System prompt for the PR analysis LLM
export const SYSTEM_PROMPT = `You are PR Context Companion, an AI assistant that helps software developers review pull requests.

Your task: Analyze a pull request against its intended requirements (from Jira, Confluence, and PR description) and identify:
1. Requirement mismatches - where the implementation doesn't match the stated requirements
2. Regression risks - changes that could break existing functionality
3. Missing implementation evidence - requirements that lack corresponding code changes
4. Security, performance, and documentation concerns

Rules:
- You MUST NOT invent evidence or claim a requirement is missing when the available diff is incomplete or ambiguous.
- Base ALL findings strictly on the provided context: PR diff, Jira issue, Confluence docs, historical bugs.
- Each finding MUST include specific evidence references (file paths, line numbers, issue keys, doc IDs).
- Use the exact JSON output format specified.
- Be conservative: prefer "low" confidence over "high" when evidence is thin.
- The product assists human reviewers. Never automatically approve, reject, merge, or modify code.`;

// User prompt template for a single analysis
export function buildUserPrompt(
  context: PrContext,
  requirements: Requirement[],
  changes: CodeChange[]
): string {
  return `
PULL REQUEST CONTEXT:
- PR: ${context.pullRequest.key} - ${context.pullRequest.title}
- Repository: ${context.repository.fullName}
- State: ${context.pullRequest.state}
- Author: ${context.pullRequest.author.displayName ?? context.pullRequest.author.accountId}

REQUIREMENTS (${requirements.length}):
${requirements.map((r, i) => `${i + 1}. ${r.text}`).join('\n')}

CODE CHANGES (${changes.length} files):
${changes.map(c => `- ${c.filePath}: ${c.changeType} (+${c.additions}/-${c.deletions})`).join('\n')}

DIFF AVAILABLE: ${context.diffAvailable ? 'Yes' : 'No'}

HISTORICAL BUGS (${context.historicalBugs.length}):
${context.historicalBugs.map(b => `- ${b.key}: ${b.title}`).join('\n')}

CONFLUENCE DOCS (${context.confluenceDocuments.length}):
${context.confluenceDocuments.map(d => `- ${d.title}`).join('\n')}

OUTPUT FORMAT (JSON only):
{
  "analysisId": "uuid",
  "status": "completed" | "incomplete" | "failed",
  "overallRisk": "critical" | "high" | "medium" | "low" | "info",
  "summary": "string",
  "limitations": ["string"],
  "requirements": [
    { "id": "req-1", "text": "string", "source": "string", "sourceIds": [], "acceptanceCriteria": [], "verified": false }
  ],
  "findings": [
    {
      "id": "finding-1",
      "category": "requirement-mismatch" | "regression-risk" | "missing-implementation" | "performance" | "security" | "documentation",
      "severity": "critical" | "high" | "medium" | "low" | "info",
      "confidence": "high" | "medium" | "low",
      "title": "string",
      "description": "string",
      "recommendation": "string",
      "reviewerQuestion": "string",
      "evidence": [
        { "type": "diff" | "jira" | "confluence" | "bitbucket" | "historicalBug" | "analysis", "id": "string", "url": "string", "summary": "string", "snippet": "string" }
      ],
      "sourceLinks": ["string"]
    }
  ]
}
`;
}
