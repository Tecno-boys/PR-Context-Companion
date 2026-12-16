/**
 * Historical bug matching.
 *
 * Searches and ranks historical bugs/issues by similarity to the current PR,
 * so reviewers can see if similar changes have caused regressions before.
 *
 * This module operates purely on the Jira issue data available in context;
 * it does not call external search services.
 */
import type { HistoricalBug, JiraIssue, PullRequest } from '../../shared/types';
import type { CodeChange } from '../../analysis/diff-analysis';
import { rankHistoricalBugs } from '../ranking';

// ---------------------------------------------------------------------------
// Search helpers
// ---------------------------------------------------------------------------

/** Search historical bugs by keyword query against Jira issues.
 * Returns bugs whose title/summary contains the query terms. */
export function searchHistoricalBugsByQuery(
  query: string,
  jiraIssues: JiraIssue[],
): HistoricalBug[] {
  const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 2);
  if (terms.length === 0) return [];

  return jiraIssues
    .filter(issue => {
      const haystack = `${issue.summary} ${issue.description ?? ''}`.toLowerCase();
      return terms.some(term => haystack.includes(term));
    })
    .map(issue => ({
      id: issue.id,
      key: issue.key,
      title: issue.summary,
      status: mapJiraStatusToBugStatus(issue.status),
      severity: issue.priority,
      relatedRequirement: undefined,
      url: issue.url,
    }));
}

/** Find bugs related to the same files modified in the PR. */
export function findBugsByFileOverlap(
  changes: CodeChange[],
  jiraIssues: JiraIssue[],
): HistoricalBug[] {
  const changedPaths = changes.map(c => c.filePath.toLowerCase());
  return jiraIssues
    .filter(issue => {
      const desc = (issue.description ?? '').toLowerCase();
      return changedPaths.some(path => desc.includes(path));
    })
    .map(issue => ({
      id: issue.id,
      key: issue.key,
      title: issue.summary,
      status: mapJiraStatusToBugStatus(issue.status),
      severity: issue.priority,
      relatedRequirement: undefined,
      url: issue.url,
    }));
}

/** Find bugs with similar requirement/acceptance criteria keywords. */
export function findBugsByRequirementKeywords(
  requirements: { text: string; sourceIds: string[] }[],
  jiraIssues: JiraIssue[],
): HistoricalBug[] {
  const keywords = new Set<string>();
  for (const req of requirements) {
    const tokens = req.text.toLowerCase().match(/\b\w{4,}\b/g) ?? [];
    for (const t of tokens) keywords.add(t);
  }
  if (keywords.size === 0) return [];

  return jiraIssues
    .filter(issue => {
      const haystack = `${issue.summary} ${issue.description ?? ''}`.toLowerCase();
      return [...keywords].some(k => haystack.includes(k));
    })
    .map(issue => ({
      id: issue.id,
      key: issue.key,
      title: issue.summary,
      status: mapJiraStatusToBugStatus(issue.status),
      severity: issue.priority,
      relatedRequirement: undefined,
      url: issue.url,
    }));
}

/** Map Jira issue status to HistoricalBug status. */
function mapJiraStatusToBugStatus(status: JiraIssue['status']): HistoricalBug['status'] {
  switch (status) {
    case 'IN_PROGRESS':
    case 'REOPENED':
      return 'OPEN';
    case 'RESOLVED':
      return 'RESOLVED';
    case 'CLOSED':
      return 'CLOSED';
    default:
      return 'OPEN';
  }
}

// ---------------------------------------------------------------------------
// Matching entry point
// ---------------------------------------------------------------------------

/** Match historical bugs for the PR using multiple strategies and rank them. */
export function matchHistoricalBugs(params: {
  pullRequest: PullRequest;
  changes: CodeChange[];
  jiraIssues: JiraIssue[];
  requirements: { text: string; sourceIds: string[] }[];
  maxResults?: number;
}): HistoricalBug[] {
  const { pullRequest, changes, jiraIssues, requirements, maxResults = 10 } = params;

  // Strategy 1: search by PR title
  const byTitle = searchHistoricalBugsByQuery(pullRequest.title, jiraIssues);

  // Strategy 2: search by file overlap
  const byFiles = findBugsByFileOverlap(changes, jiraIssues);

  // Strategy 3: search by requirement keywords
  const byRequirements = findBugsByRequirementKeywords(requirements, jiraIssues);

  // Combine and deduplicate by key
  const combined = new Map<string, HistoricalBug>();
  for (const bug of [...byTitle, ...byFiles, ...byRequirements]) {
    if (!combined.has(bug.key)) {
      combined.set(bug.key, bug);
    }
  }

  // Rank by relevance
  const ranked = rankHistoricalBugs(
    [...combined.values()],
    pullRequest,
    changes,
  );

  return ranked.slice(0, maxResults).map(r => ({
    ...r.item,
    similarity: Math.max(0, Math.min(1, r.score)),
    matchReasons: r.reasons.length > 0 ? r.reasons : ['keyword-match'],
  }));
}

/** Compute a similarity score between two bugs (for deduplication/clustering). */
export function bugSimilarity(a: HistoricalBug, b: HistoricalBug): number {
  const titleSim = tokenJaccard(a.title, b.title);
  const sevMatch = a.severity?.name === b.severity?.name ? 0.2 : 0;
  const statusMatch = a.status === b.status ? 0.1 : 0;
  return Math.min(1, titleSim + sevMatch + statusMatch);
}

/** Simple token-based Jaccard (mirrored from ranking for independence). */
function tokenJaccard(a: string, b: string): number {
  const tokensA = new Set(a.toLowerCase().match(/\b\w+\b/g) ?? []);
  const tokensB = new Set(b.toLowerCase().match(/\b\w+\b/g) ?? []);
  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) if (tokensB.has(t)) intersection++;
  const union = tokensA.size + tokensB.size - intersection;
  return intersection / union;
}
