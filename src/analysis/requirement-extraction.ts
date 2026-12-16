/**
 * Requirement extraction from Jira issues, Confluence docs, or PR description.
 *
 * Extracts requirements, acceptance criteria, and verifies them against
 * the code changes in the PR diff. All extraction is conservative: absence
 * of evidence is recorded as unverified, never as "missing".
 */
import type { PrContext, Requirement, RequirementStatus, RiskFinding } from '../shared/types';
import type { CodeChange } from './diff-analysis';
import { parseDiff } from './diff-analysis';
import { HeuristicRiskClassifier } from './risk-classification';
import {
  EXTRACTION_SYSTEM_PROMPT,
  buildExtractionUserPrompt,
  invokeWithRetry,
} from './providers/provider';
import type { AIProvider } from './providers/provider';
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

/** Significant keywords of a requirement (text + acceptance criteria). */
const CODE_STOPWORDS = new Set([
  'export', 'import', 'return', 'function', 'const', 'class', 'public',
  'private', 'static', 'void', 'null', 'true', 'false', 'string', 'number',
  'boolean', 'async', 'await', 'throw', 'throws', 'types', 'interface',
]);

function requirementKeywords(req: Requirement): string[] {
  const text = `${req.text} ${req.acceptanceCriteria.join(' ')}`.toLowerCase();
  return text.match(/\b\w{4,}\b/g)?.filter((k) => !STOPWORDS.has(k) && !CODE_STOPWORDS.has(k)) ?? [];
}

/** Source IDs known to belong to this PR's context (for not_applicable). */
function contextSourceIds(context: PrContext): Set<string> {
  const ids = new Set<string>();
  ids.add(context.pullRequest.key);
  ids.add(context.pullRequest.id);
  for (const k of context.pullRequest.linkedIssueKeys ?? []) ids.add(k);
  for (const issue of context.jiraIssues) {
    ids.add(issue.key);
    ids.add(issue.id);
  }
  for (const c of context.issueKeyCandidates) ids.add(c.key);
  return ids;
}

/**
 * Assess each requirement's coverage status against the code changes.
 *
 * Conservative by design (see docs/AI_BEHAVIOUR.md):
 * - `supported_by_change`: a source ID appears in a changed path, or
 *   requirement terms appear in the diff content. Strong evidence only.
 * - `needs_human_verification`: related files changed (keyword path hit)
 *   but the diff does not establish implementation; or the diff is
 *   unavailable/truncated; or there are no changes to compare against.
 *   This is the brief's account-lockout example: the login controller
 *   changed, yet lockout behaviour cannot be confirmed from the evidence.
 * - `potential_gap`: diff and changed-file list are complete, changes
 *   exist, and there is no path or diff evidence for this requirement.
 * - `not_applicable`: the requirement's sources are unrelated to this PR
 *   (none of its source IDs occur in the PR context) and nothing matched.
 *
 * `verified` keeps its legacy meaning (any path/diff evidence) for
 * backwards compatibility with existing consumers/tests.
 */
export function assessRequirementStatuses(
  requirements: Requirement[],
  changes: CodeChange[],
  context: PrContext,
): Requirement[] {
  const diffTextLower = (context.diffText ?? '').toLowerCase();
  const hunkTextLower = changes
    .flatMap((c) => c.hunks.flatMap((h) => h.lines.map((l) => l.content)))
    .join('\n')
    .toLowerCase();
  const corpus = `${diffTextLower}\n${hunkTextLower}`;
  const knownIds = contextSourceIds(context);
  const evidenceComplete =
    context.diffAvailable && !context.diffTruncated && !context.changedFilesTruncated;

  return requirements.map((req) => {
    const keywords = requirementKeywords(req);
    const sourceHitPath = changes.find((c) =>
      req.sourceIds.some((sid) => sid && c.filePath.toLowerCase().includes(sid.toLowerCase())),
    );
    const keywordPathHit = changes.find((c) =>
      keywords.some((k) => c.filePath.toLowerCase().includes(k)),
    );
    const diffHit = corpus.length > 0 && keywords.some((k) => corpus.includes(k));
    const verified = Boolean(sourceHitPath || keywordPathHit || diffHit);

    let status: RequirementStatus;
    let statusExplanation: string;
    if (sourceHitPath || diffHit) {
      status = 'supported_by_change';
      statusExplanation = sourceHitPath
        ? `Changed file ${sourceHitPath.filePath} references requirement source ${req.sourceIds.find((sid) => sourceHitPath.filePath.toLowerCase().includes(sid.toLowerCase()))}.`
        : 'Requirement terms appear in the available diff content.';
    } else if (keywordPathHit) {
      status = 'needs_human_verification';
      statusExplanation = `Related file ${keywordPathHit.filePath} changed, but the available evidence does not establish that this requirement is implemented.`;
    } else if (req.sourceIds.length > 0 && !req.sourceIds.some((sid) => knownIds.has(sid))) {
      status = 'not_applicable';
      statusExplanation = 'None of this requirement\'s source IDs belong to this pull request\'s context.';
    } else if (!evidenceComplete) {
      status = 'needs_human_verification';
      statusExplanation = !context.diffAvailable
        ? 'No diff was retrieved, so this requirement cannot be verified from the available context.'
        : context.diffTruncated
          ? 'The diff is truncated, so absence of matching evidence is not proof of a gap.'
          : 'The changed-file list is truncated, so the available evidence does not establish whether this requirement is implemented elsewhere.';
    } else if (changes.length === 0) {
      status = 'needs_human_verification';
      statusExplanation = 'The pull request contains no code changes to compare against this requirement.';
    } else if (keywords.length === 0) {
      status = 'needs_human_verification';
      statusExplanation = 'The requirement text has no distinctive terms to match against the changes.';
    } else {
      status = 'potential_gap';
      statusExplanation = 'The available diff and changed-file evidence are complete, and no changed file or diff hunk matches this requirement; implementation may exist under different terminology or outside the changed files.';
    }

    return { ...req, verified, status, statusExplanation };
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
 * - `matchedRequirements`: requirements assessed `supported_by_change`.
 * - `missingRequirements`: only `potential_gap` requirements (complete
 *   diff, no evidence). `needs_human_verification` requirements are NOT
 *   reported as missing (absence of evidence is not evidence of absence).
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
  const assessed = assessRequirementStatuses(requirements, effectiveChanges, context);

  const classifier = new HeuristicRiskClassifier();
  const findings = classifier.classify(context, assessed, effectiveChanges);

  return {
    matchedRequirements: assessed.filter((r) => r.status === 'supported_by_change'),
    // Only true potential gaps count as missing; needs_human_verification
    // and not_applicable requirements are never reported as missing.
    missingRequirements: assessed.filter((r) => r.status === 'potential_gap'),
    findings,
  };
}

// ---------------------------------------------------------------------------
// Optional provider-backed extraction (heuristic remains the default)
// ---------------------------------------------------------------------------

/**
 * Extract requirements with a model when a provider is configured.
 * Any failure — provider error, timeout, malformed output — falls back
 * to the deterministic heuristic extractor, and every returned item is
 * shape-validated and size-bounded before use. Model output never
 * introduces new source IDs: provenance always comes from the caller.
 */
export async function extractRequirementsWithAI(
  text: string,
  source: string,
  sourceIds: string[],
  provider: AIProvider,
): Promise<Requirement[]> {
  const fallback = (): Requirement[] => extractRequirements(text, source, sourceIds);
  if (!text || !text.trim()) return [];

  const response = await invokeWithRetry(
    provider,
    {
      system: EXTRACTION_SYSTEM_PROMPT,
      user: buildExtractionUserPrompt(text, source),
      temperature: 0,
      timeoutMs: 10_000,
    },
    { maxRetries: 0 },
  );
  if (!response.ok || response.output === undefined) return fallback();

  const raw = response.output as { requirements?: unknown };
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.requirements)) return fallback();

  const requirements: Requirement[] = [];
  for (const item of raw.requirements.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.text !== 'string' || !rec.text.trim()) continue;
    const criteria = Array.isArray(rec.acceptanceCriteria)
      ? rec.acceptanceCriteria.filter((c): c is string => typeof c === 'string').map((c) => c.slice(0, 1000))
      : [];
    requirements.push({
      id: `req-${requirements.length + 1}`,
      text: rec.text.trim().slice(0, 2000),
      source,
      sourceIds: [...sourceIds],
      acceptanceCriteria: criteria,
      verified: false,
    });
  }

  return requirements.length > 0 ? requirements : fallback();
}
