/**
 * Pure normalization helpers for Jira data: status mapping, acceptance
 * criteria extraction, keyword extraction and explainable bug matching.
 * No network access; fully unit-testable.
 */
import type { HistoricalBug, JiraIssue, Requirement } from '../../shared/types';

export const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d{1,9}$/;

export function isValidIssueKey(key: string): boolean {
  return ISSUE_KEY_PATTERN.test(key);
}

type StatusFields = { name?: unknown; statusCategory?: { key?: unknown } };

/** Coarse mapping onto the shared enum. The exact workflow name is preserved separately in `statusName`. */
export function mapIssueStatus(status: StatusFields | undefined): JiraIssue['status'] {
  const name = typeof status?.name === 'string' ? status.name : '';
  const category = status?.statusCategory?.key;
  if (/re-?open/i.test(name)) return 'REOPENED';
  if (category === 'done') return /closed/i.test(name) ? 'CLOSED' : 'RESOLVED';
  if (category === 'indeterminate') return 'IN_PROGRESS';
  return 'OPEN';
}

export function mapBugStatus(status: StatusFields | undefined): HistoricalBug['status'] {
  const mapped = mapIssueStatus(status);
  if (mapped === 'CLOSED') return 'CLOSED';
  if (mapped === 'RESOLVED') return 'RESOLVED';
  return 'OPEN';
}

const AC_HEADING = /^(?:#{1,6}\s*)?\**\s*acceptance\s+criteri(?:a|on)\s*\**\s*:?\s*\**\s*(.*)$/i;
const SECTION_BREAK = /^(?:#{1,6}\s+\S|\**[A-Z][A-Za-z /&-]{2,40}\**\s*:\s*\**$)/;

/**
 * Find an "Acceptance Criteria" section inside a description and return its text.
 * Used only when no dedicated custom field exists; the source is recorded so the UI can say so.
 */
export function extractAcceptanceCriteriaSection(description: string | undefined): string | undefined {
  if (!description) return undefined;
  const lines = description.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].trim().match(AC_HEADING);
    if (!match) continue;
    const collected: string[] = [];
    if (match[1]) collected.push(match[1]);
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (SECTION_BREAK.test(line.trim()) && !AC_HEADING.test(line.trim())) break;
      collected.push(line);
    }
    const text = collected.join('\n').trim();
    return text === '' ? undefined : text;
  }
  return undefined;
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const CHECKBOX = /^\[[ xX]\]\s+/;
const GHERKIN_CONTINUATION = /^(?:when|then|and|but)\b/i;
const GHERKIN_START = /^(?:given|when|then|and|but)\b/i;

/** Split acceptance-criteria text into individual criteria, merging Given/When/Then steps. */
export function splitCriteria(text: string | undefined): string[] {
  if (!text) return [];
  const criteria: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(BULLET, '').trim().replace(CHECKBOX, '');
    if (line === '' || /^#{1,6}\s/.test(line)) continue;
    const previous = criteria[criteria.length - 1];
    if (previous && GHERKIN_CONTINUATION.test(line) && GHERKIN_START.test(previous)) {
      criteria[criteria.length - 1] = `${previous} ${line}`;
    } else {
      criteria.push(line);
    }
  }
  return criteria;
}

/** One requirement per issue: the summary is the requirement, acceptance criteria are its checks. */
export function requirementsFromIssue(issue: JiraIssue): Requirement[] {
  return [
    {
      id: `req-${issue.key}`,
      text: issue.summary,
      source: `Jira ${issue.key}`,
      sourceIds: [issue.key],
      acceptanceCriteria: splitCriteria(issue.acceptanceCriteria),
      verified: false,
    },
  ];
}

const STOPWORDS = new Set(
  'this that with from have been were will would should could when then than them they their there what which while where about after before into over under also only some such more most other just like make made does done fix fixed fixes bug issue error when using used need needs add added adds update updated remove removed support feature'.split(' '),
);

/** Significant lowercase terms, most frequent first, then in order of appearance. */
export function extractKeywords(text: string, max: number): string[] {
  const counts = new Map<string, number>();
  for (const token of text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []) {
    if (!STOPWORDS.has(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([term]) => term);
}

export interface BugCandidate {
  key: string;
  id: string;
  summary: string;
  projectKey?: string;
  labels: string[];
  components: string[];
}

export interface BugMatchSource {
  terms: string[];
  projectKey?: string;
  labels: string[];
  components: string[];
}

/** Score a candidate bug against the source issue and say why. Returns undefined when nothing concrete matches. */
export function scoreBug(
  candidate: BugCandidate,
  source: BugMatchSource,
): { similarity: number; reasons: string[] } | undefined {
  const candidateTerms = new Set(extractKeywords(candidate.summary, 30));
  const sharedTerms = source.terms.filter((term) => candidateTerms.has(term));
  const sharedComponents = candidate.components.filter((c) => source.components.includes(c));
  const sharedLabels = candidate.labels.filter((l) => source.labels.includes(l));

  const reasons: string[] = [];
  if (sharedTerms.length > 0) reasons.push(`shares terms: ${sharedTerms.slice(0, 5).join(', ')}`);
  if (sharedComponents.length > 0) reasons.push(`shared component: ${sharedComponents.join(', ')}`);
  if (sharedLabels.length > 0) reasons.push(`shared label: ${sharedLabels.join(', ')}`);
  if (reasons.length === 0) return undefined;
  if (candidate.projectKey && candidate.projectKey === source.projectKey) reasons.push(`same project: ${candidate.projectKey}`);

  const union = new Set([...source.terms, ...candidateTerms]).size || 1;
  let similarity = sharedTerms.length / union;
  if (sharedComponents.length > 0) similarity += 0.15;
  if (sharedLabels.length > 0) similarity += 0.15;
  if (candidate.projectKey && candidate.projectKey === source.projectKey) similarity += 0.05;
  return { similarity: Math.round(Math.min(similarity, 1) * 100) / 100, reasons };
}

/** Make a term safe to embed in a quoted JQL/CQL string. */
export function sanitizeSearchTerm(term: string): string {
  return term.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
}