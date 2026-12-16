/**
 * Context relevance ranking.
 *
 * Ranks and filters context items (Jira issues, Confluence docs, historical
 * bugs, code files) by relevance to the PR so the model receives the most
 * signal-rich, bounded input. This reduces token usage and hallucination risk.
 *
 * Ranking signals:
 * - Explicit links (PR mentions Jira key, branch name contains issue key)
 * - Textual similarity (PR title/description vs issue summary, doc title)
 * - Recency (newer issues/docs more likely relevant)
 * - Change overlap (modified files mentioned in issue/bug)
 */
import type { JiraIssue, ConfluenceDocument, HistoricalBug, PullRequest } from '../../shared/types';
import type { CodeChange } from '../../analysis/diff-analysis';

// ---------------------------------------------------------------------------
// Ranking weights (tunable via configuration)
// ---------------------------------------------------------------------------

export interface RankingConfig {
  /** Weight for explicit issue key match in PR metadata. */
  explicitLink: number;
  /** Weight for title similarity (cosine/Jaccard). */
  titleSimilarity: number;
  /** Weight for description/body similarity. */
  bodySimilarity: number;
  /** Weight for recency (newer = higher). */
  recency: number;
  /** Weight for file path overlap with issue/bug. */
  fileOverlap: number;
}

export const DEFAULT_RANKING_CONFIG: RankingConfig = {
  explicitLink: 1.0,
  titleSimilarity: 0.6,
  bodySimilarity: 0.4,
  recency: 0.2,
  fileOverlap: 0.5,
};

// ---------------------------------------------------------------------------
// Similarity utilities
// ---------------------------------------------------------------------------

/** Simple token-based Jaccard similarity between two strings. */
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

/** Normalize date string to epoch ms, or 0 if unparsable. */
function toEpochMs(dateStr: string): number {
  const ts = Date.parse(dateStr);
  return isNaN(ts) ? 0 : ts;
}

/** Recency score: 1.0 for now, decaying to 0 over ~1 year. */
function recencyScore(createdAt: string): number {
  const now = Date.now();
  const age = now - toEpochMs(createdAt);
  const yearMs = 365 * 24 * 60 * 60 * 1000;
  return Math.max(0, 1 - age / yearMs);
}

// ---------------------------------------------------------------------------
// Rankers
// ---------------------------------------------------------------------------

export interface RankedItem<T> {
  item: T;
  score: number;
  reasons: string[];
}

/** Rank Jira issues by relevance to the PR. */
export function rankJiraIssues(
  issues: JiraIssue[],
  pullRequest: PullRequest,
  changes: CodeChange[],
  config: RankingConfig = DEFAULT_RANKING_CONFIG,
): RankedItem<JiraIssue>[] {
  const prText = `${pullRequest.title} ${pullRequest.description ?? ''}`.toLowerCase();
  const changedPaths = new Set(changes.map(c => c.filePath));

  return issues.map(issue => {
    let score = 0;
    const reasons: string[] = [];

    // Explicit link: issue key appears in PR title, description, branch name, or linkedIssueKeys
    const linkedKeys = new Set(pullRequest.linkedIssueKeys ?? []);
    const branchName = pullRequest.source.branch?.name ?? '';
    const hasExplicitLink =
      linkedKeys.has(issue.key) ||
      prText.includes(issue.key.toLowerCase()) ||
      branchName.toLowerCase().includes(issue.key.toLowerCase());
    if (hasExplicitLink) {
      score += config.explicitLink;
      reasons.push('explicit-link');
    }

    // Title similarity
    const titleSim = tokenJaccard(pullRequest.title, issue.summary);
    if (titleSim > 0) {
      score += config.titleSimilarity * titleSim;
      reasons.push(`title-sim:${(titleSim * 100).toFixed(0)}%`);
    }

    // Description/body similarity
    const bodySim = tokenJaccard(prText, issue.description ?? issue.summary);
    if (bodySim > 0) {
      score += config.bodySimilarity * bodySim;
      reasons.push(`body-sim:${(bodySim * 100).toFixed(0)}%`);
    }

    // Recency
    const recency = recencyScore(issue.createdAt);
    if (recency > 0) {
      score += config.recency * recency;
      reasons.push(`recency:${(recency * 100).toFixed(0)}%`);
    }

    // File overlap: check if any changed file path appears in issue description
    if (issue.description && changedPaths.size > 0) {
      for (const path of changedPaths) {
        if (issue.description.toLowerCase().includes(path.toLowerCase())) {
          score += config.fileOverlap;
          reasons.push(`file-overlap:${path}`);
          break; // count once per issue
        }
      }
    }

    return { item: issue, score, reasons };
  }).sort((a, b) => b.score - a.score);
}

/** Rank Confluence documents by relevance to the PR. */
export function rankConfluenceDocuments(
  docs: ConfluenceDocument[],
  pullRequest: PullRequest,
  changes: CodeChange[],
  config: RankingConfig = DEFAULT_RANKING_CONFIG,
): RankedItem<ConfluenceDocument>[] {
  const prText = `${pullRequest.title} ${pullRequest.description ?? ''}`.toLowerCase();
  const changedPaths = new Set(changes.map(c => c.filePath));

  return docs.map(doc => {
    let score = 0;
    const reasons: string[] = [];

    // Title similarity
    const titleSim = tokenJaccard(pullRequest.title, doc.title);
    if (titleSim > 0) {
      score += config.titleSimilarity * titleSim;
      reasons.push(`title-sim:${(titleSim * 100).toFixed(0)}%`);
    }

    // Body similarity
    if (doc.body) {
      const bodySim = tokenJaccard(prText, doc.body);
      if (bodySim > 0) {
        score += config.bodySimilarity * bodySim;
        reasons.push(`body-sim:${(bodySim * 100).toFixed(0)}%`);
      }
    }

    // File overlap
    if (doc.body && changedPaths.size > 0) {
      for (const path of changedPaths) {
        if (doc.body.toLowerCase().includes(path.toLowerCase())) {
          score += config.fileOverlap;
          reasons.push(`file-overlap:${path}`);
          break;
        }
      }
    }

    // Recency (if available via updatedAt in body - not in type; skip)

    return { item: doc, score, reasons };
  }).sort((a, b) => b.score - a.score);
}

/** Rank historical bugs by relevance to the PR. */
export function rankHistoricalBugs(
  bugs: HistoricalBug[],
  pullRequest: PullRequest,
  changes: CodeChange[],
  config: RankingConfig = DEFAULT_RANKING_CONFIG,
): RankedItem<HistoricalBug>[] {
  const prText = `${pullRequest.title} ${pullRequest.description ?? ''}`.toLowerCase();
  const changedPaths = new Set(changes.map(c => c.filePath));

  return bugs.map(bug => {
    let score = 0;
    const reasons: string[] = [];

    // Explicit link: bug key in PR metadata
    const linkedKeys = new Set(pullRequest.linkedIssueKeys ?? []);
    const branchName = pullRequest.source.branch?.name ?? '';
    const hasExplicitLink =
      linkedKeys.has(bug.key) ||
      prText.includes(bug.key.toLowerCase()) ||
      branchName.toLowerCase().includes(bug.key.toLowerCase());
    if (hasExplicitLink) {
      score += config.explicitLink;
      reasons.push('explicit-link');
    }

    // Title similarity
    const titleSim = tokenJaccard(pullRequest.title, bug.title);
    if (titleSim > 0) {
      score += config.titleSimilarity * titleSim;
      reasons.push(`title-sim:${(titleSim * 100).toFixed(0)}%`);
    }

    // Body similarity (description not in type; use title)
    const bodySim = tokenJaccard(prText, bug.title);
    if (bodySim > 0) {
      score += config.bodySimilarity * bodySim;
      reasons.push(`body-sim:${(bodySim * 100).toFixed(0)}%`);
    }

    // File overlap
    if (changedPaths.size > 0) {
      for (const path of changedPaths) {
        if (bug.title.toLowerCase().includes(path.toLowerCase())) {
          score += config.fileOverlap;
          reasons.push(`file-overlap:${path}`);
          break;
        }
      }
    }

    // Severity boost
    if (bug.severity?.name) {
      const sev = bug.severity.name.toLowerCase();
      if (sev.includes('critical') || sev.includes('high') || sev.includes('blocker')) {
        score += 0.3;
        reasons.push('high-severity');
      }
    }

    return { item: bug, score, reasons };
  }).sort((a, b) => b.score - a.score);
}

/** Rank code changes by relevance to requirements. */
export function rankCodeChanges(
  changes: CodeChange[],
  requirements: { id: string; text: string; sourceIds: string[] }[],
): RankedItem<CodeChange>[] {
  const reqText = requirements.map(r => r.text).join(' ').toLowerCase();
  const reqIds = new Set(requirements.flatMap(r => r.sourceIds));

  return changes.map(change => {
    let score = 0;
    const reasons: string[] = [];

    // File path overlap with requirement source IDs
    for (const id of reqIds) {
      if (change.filePath.toLowerCase().includes(id.toLowerCase())) {
        score += 1.0;
        reasons.push(`file-id-match:${id}`);
      }
    }

    // Textual similarity between change summary and requirements
    const sim = tokenJaccard(change.filePath, reqText);
    if (sim > 0) {
      score += 0.5 * sim;
      reasons.push(`text-sim:${(sim * 100).toFixed(0)}%`);
    }

    // Prefer modified/added over deleted
    if (change.changeType === 'modified' || change.changeType === 'added') {
      score += 0.2;
      reasons.push('mod-add');
    }

    return { item: change, score, reasons };
  }).sort((a, b) => b.score - a.score);
}

/** Filter ranked items by minimum score threshold. */
export function filterByThreshold<T>(
  ranked: RankedItem<T>[],
  threshold: number = 0.1,
): RankedItem<T>[] {
  return ranked.filter(r => r.score >= threshold);
}

/** Take top N items. */
export function takeTop<T>(ranked: RankedItem<T>[], n: number): RankedItem<T>[] {
  return ranked.slice(0, n);
}
