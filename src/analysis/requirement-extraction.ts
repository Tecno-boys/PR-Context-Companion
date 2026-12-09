/**
 * Requirement extraction from Jira issues, Confluence docs, or PR description.
 *
 * Extracts requirements, acceptance criteria, and verifies them against
 * the code changes in the PR diff. All extraction is conservative: absence
 * of evidence is recorded as unverified, never as "missing".
 */
import type { PrContext, Requirement, RiskFinding } from '../shared/types';
import type { CodeChange } from './diff-analysis';
import { parseDiff } from './diff-analysis';
import { HeuristicRiskClassifier } from './risk-classification';
import {
  extractRequirementsFromJira,
  extractRequirementsFromConfluence,
} from '../context/normalization';

/** Common English stopwords ignored during keyword matching. */
const STOPWORDS = new Set([
  'this', 'that', 'with', 'from', 'have', 'will', 'must', 'should', 'user',
  'users', 'when', 'then', 'than', 'there', 'their', 'they', 'them', 'what',
  'which', 'where', 'into', 'onto', 'also', 'able', 'need', 'needs', 'want',
  'wants', 'wanted', 'system', 'page', 'code', 'file', 'test', 'tests',
  'data', 'make', 'made', 'some', 'such', 'only', 'more', 'most', 'very',
]);

// ---------------------------------------------------------------------------
// Text-based extraction
// ---------------------------------------------------------------------------

/**
 * Extract requirements from free-text input such as a PR description.
 * Recognizes common patterns:
 * - "Requirement: ..." / "User story: ..."
 * - "As a ... I want ... so that ..." user stories
 * - Bullet items under "Requirements" / "Acceptance criteria" headings
 */
export function extractRequirements(
  text: string,
  source = 'PR Description',
  sourceIds: string[] = [],
): Requirement[] {
  if (!text || !text.trim()) return [];

  const requirements: Requirement[] = [];
  const lines = text.split('\n');

  let inRequirementsBlock = false;
  let inAcceptanceBlock = false;
  let currentRequirement: Requirement | null = null;

  const pushRequirement = (reqText: string) => {
    const trimmed = reqText.trim();
    if (!trimmed) return;
    if (currentRequirement) {
      requirements.push(currentRequirement);
    }
    currentRequirement = {
      id: `req-${requirements.length + 1}`,
      text: trimmed,
      source,
      sourceIds: [...sourceIds],
      acceptanceCriteria: [],
      verified: false,
    };
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Explicit requirement markers
    const reqMatch = line.match(/^(?:requirement|user story)\s*[-:]\s*(.+)$/i);
    if (reqMatch) {
      pushRequirement(reqMatch[1]);
      inAcceptanceBlock = false;
      continue;
    }

    // "As a ... I want ... so that ..." user stories
    if (/^as an?\b/i.test(line) && /\bi want\b/i.test(line)) {
      pushRequirement(line);
      inAcceptanceBlock = false;
      continue;
    }

    // Headings
    if (/^#+\s*(requirements?|acceptance criteria|definition of done)\b/i.test(line)) {
      inRequirementsBlock = /^#+\s*requirements?/i.test(line);
      inAcceptanceBlock = /acceptance criteria|definition of done/i.test(line);
      continue;
    }

    // Bullet lines inside an acceptance-criteria block
    if (inAcceptanceBlock && /^[-*•]\s+/.test(line)) {
      const item = line.replace(/^[-*•]\s+/, '').trim();
      if (!item) continue;
      const cr = currentRequirement;
      if (cr) {
        (cr as Requirement).acceptanceCriteria.push(item);
      } else if (requirements.length > 0) {
        const last = requirements[requirements.length - 1];
        (last as { acceptanceCriteria: string[] }).acceptanceCriteria.push(item);
      }
      continue;
    }

    // Bullet lines inside a requirements block
    if (inRequirementsBlock && /^[-*•]\s+/.test(line)) {
      const item = line.replace(/^[-*•]\s+/, '').trim();
      if (item) {
        pushRequirement(item);
      }
    }
  }

  if (currentRequirement) {
    requirements.push(currentRequirement);
  }

  return requirements;
}

// ---------------------------------------------------------------------------
// Context-based extraction
// ---------------------------------------------------------------------------

/** Extract requirements from all available context sources, deduplicated by
 * normalized text with provenance preserved. */
export function extractRequirementsFromContext(context: PrContext): Requirement[] {
  const collected: Requirement[] = [];

  for (const issue of context.jiraIssues) {
    collected.push(...extractRequirementsFromJira(issue));
  }

  for (const doc of context.confluenceDocuments) {
    collected.push(...extractRequirementsFromConfluence(doc));
  }

  const description = context.pullRequest.description ?? '';
  if (description) {
    collected.push(
      ...extractRequirements(
        description,
        `PR ${context.pullRequest.key}`,
        [context.pullRequest.key, context.pullRequest.id].filter(Boolean),
      ),
    );
  }

  // Deduplicate by normalized text, renumbering ids deterministically.
  const seen = new Set<string>();
  const deduped: Requirement[] = [];
  for (const req of collected) {
    const key = req.text.trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      deduped.push({ ...req, id: `req-${deduped.length + 1}` });
    }
  }

  return deduped;
}

// ---------------------------------------------------------------------------
// Requirement verification against code changes
// ---------------------------------------------------------------------------

/** Mark which requirements have code evidence in the changed file list.
 * Deliberately conservative: no match only means "unverified", never
 * "missing". */
export function verifyRequirementsAgainstChanges(
  requirements: Requirement[],
  changes: { path: string; additions: number; deletions: number; status: 'A' | 'M' | 'D' | 'R' }[],
): Requirement[] {
  return requirements.map((req) => {
    const keywords = req.text
      .toLowerCase()
      .match(/\b\w{4,}\b/g)
      ?.filter((k) => !STOPWORDS.has(k)) ?? [];

    if (keywords.length === 0 || changes.length === 0) {
      return { ...req, verified: false };
    }

    const verified = changes.some((change) => {
      const pathLower = change.path.toLowerCase();
      if (req.sourceIds.some((sid) => sid && pathLower.includes(sid.toLowerCase()))) return true;
      return keywords.some((k) => pathLower.includes(k));
    });

    return { ...req, verified };
  });
}

// ---------------------------------------------------------------------------
// Requirement analysis (matched / unverified / findings)
// ---------------------------------------------------------------------------

/** Derive structured code changes from context when none were supplied:
 * parse the diff text when available, otherwise synthesize change records
 * from the changed-file list. */
export function deriveChanges(context: PrContext): CodeChange[] {
  if (context.diffText) {
    const parsed = parseDiff(context.diffText);
    if (parsed.length > 0) return parsed;
  }
  const statusMap: Record<string, CodeChange['changeType']> = {
    A: 'added',
    M: 'modified',
    D: 'deleted',
    R: 'renamed',
  };
  return context.changedFiles.map((f) => ({
    filePath: f.path,
    changeType: statusMap[f.status] ?? 'modified',
    additions: f.additions,
    deletions: f.deletions,
    hunks: [],
  }));
}

/**
 * Analyze requirements against the PR's code changes.
 *
 * - `matchedRequirements`: requirements with evidence in the changed files.
 * - `missingRequirements`: only populated when the diff is available and
 *   not truncated; otherwise unverified requirements are NOT reported as
 *   missing (absence of evidence is not evidence of absence).
 * - `findings`: deterministic heuristic findings that cite context evidence.
 */
export async function analyzeRequirements(
  context: PrContext,
  requirements: Requirement[],
  changes?: CodeChange[],
): Promise<{
  matchedRequirements: Requirement[];
  missingRequirements: Requirement[];
  findings: RiskFinding[];
}> {
  const effectiveChanges = changes && changes.length > 0 ? changes : deriveChanges(context);
  const verified = verifyRequirementsAgainstChanges(
    requirements,
    effectiveChanges.map((c) => ({
      path: c.filePath,
      additions: c.additions,
      deletions: c.deletions,
      status: (c.changeType === 'added' ? 'A' : c.changeType === 'deleted' ? 'D' : c.changeType === 'renamed' ? 'R' : 'M') as 'A' | 'M' | 'D' | 'R',
    })),
  );

  const diffUsable = context.diffAvailable && !context.diffTruncated;
  const classifier = new HeuristicRiskClassifier();
  const findings = classifier.classify(context, verified, effectiveChanges);

  return {
    matchedRequirements: verified.filter((r) => r.verified),
    missingRequirements: diffUsable ? verified.filter((r) => !r.verified) : [],
    findings,
  };
}
