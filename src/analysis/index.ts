/**
 * Analysis orchestration.
 *
 * Orchestrates the complete pipeline:
 * 1. Derive code changes from the supplied diff/changes, falling back to
 *    `context.diffText` and then `context.changedFiles`.
 * 2. Deduplicate and relevance-rank Jira issues / Confluence docs so the
 *    most relevant evidence is prioritized for extraction and prompting
 *    (reordering only — validation still uses the original context).
 * 3. Use caller-supplied requirements when present (the resolver passes
 *    `requirementsFromIssue` results); otherwise extract requirements from
 *    the prioritized context sources.
 * 4. Verify requirements against code changes (conservative: unverified
 *    never means "missing" unless the diff is complete).
 * 5. Classify risks (AI provider when configured, heuristic fallback).
 * 6. Sanitize findings so every claim traces to retrieved context, then
 *    pass the canonical resolver gate (`src/analysis/validate.ts`) so the
 *    returned `AnalysisResult` is always safe to render.
 */
import type {
  ConfluenceDocument,
  JiraIssue,
  PrContext,
  Requirement,
  AnalysisResult,
  Severity,
} from '../shared/types';
import type { CodeChange } from './diff-analysis';
import {
  extractRequirementsFromContext,
  assessRequirementStatuses,
  deriveChanges,
} from './requirement-extraction';
import { AIRiskClassifier } from './risk-classification';
import { rankConfluenceDocuments, rankJiraIssues } from '../context/ranking';
import { sanitizeFindings } from './providers/provider';
import type { AIProvider } from './providers/provider';
import { finalizeAnalysis, validateAnalysisResult, MAX_TEXT_CHARS } from './validate';

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

/** Highest severity present in findings, defaulting to 'low'. */
function overallRiskOf(findings: AnalysisResult['findings']): Severity {
  for (const level of SEVERITY_ORDER) {
    if (findings.some((f) => f.severity === level)) return level;
  }
  return 'low';
}

/** Bound requirement text to the canonical validator's size limit. */
function boundRequirements(requirements: Requirement[]): Requirement[] {
  return requirements.map((r) => ({
    ...r,
    text: r.text.slice(0, MAX_TEXT_CHARS),
    acceptanceCriteria: r.acceptanceCriteria.map((c) => c.slice(0, MAX_TEXT_CHARS)),
  }));
}

function dedupeBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Initial relevance prioritization (Week 1-2 scope): deduplicate retrieved
 * Jira issues / Confluence documents and order them by relevance to this PR
 * and its changes. This only reorders evidence — the set of IDs, URLs and
 * paths is unchanged, so evidence validation against the original context
 * remains exact. Developer 1's retrieval already bounds sizes and records
 * truncation; this step decides what the engine looks at first.
 */
function prioritizeContext(context: PrContext, changes: CodeChange[]): PrContext {
  const issues = dedupeBy<JiraIssue>(context.jiraIssues, (i) => i.key || i.id);
  const docs = dedupeBy<ConfluenceDocument>(context.confluenceDocuments, (d) => d.id || d.title);
  return {
    ...context,
    jiraIssues: rankJiraIssues(issues, context.pullRequest, changes).map((r) => r.item),
    confluenceDocuments: rankConfluenceDocuments(docs, context.pullRequest, changes).map((r) => r.item),
  };
}

/** Optional dependency injection for the live model provider. The Forge
 * resolver does not pass one today; production wiring belongs in the
 * Forge backend (see docs/AI_INTEGRATION_HANDOFF.md), never in the UI. */
export interface RunAnalysisOptions {
  provider?: AIProvider | null;
}

/** Run full analysis with provider fallback. Never throws for analysis
 * reasons: malformed candidate findings are omitted with a limitation. */
export async function runAnalysis(
  context: PrContext,
  requirements: Requirement[],
  changes: CodeChange[],
  options: RunAnalysisOptions = {},
): Promise<AnalysisResult> {
  // 1. Changes: caller-supplied wins; otherwise derive from the context.
  const effectiveChanges = changes.length > 0 ? changes : deriveChanges(context);

  // 2. Prioritize context: dedupe + relevance-rank issues/docs so the most
  // relevant evidence drives extraction and prompting first.
  const prioritizedContext = prioritizeContext(context, effectiveChanges);

  // 3. Requirements: caller-supplied wins; otherwise extract from the
  // prioritized context.
  const baseRequirements = requirements.length > 0
    ? requirements
    : extractRequirementsFromContext(prioritizedContext);

  // 4. Assess requirement coverage against changed files/diff.
  const verifiedRequirements = boundRequirements(
    assessRequirementStatuses(baseRequirements, effectiveChanges, context),
  );

  // 5. Classify risks (AI provider when configured, heuristic fallback).
  // The classifier receives the prioritized ordering; sanitization and
  // validation below still run against the original context.
  // Explicit injection wins; the legacy globalThis seam remains only as a
  // backwards-compatible fallback for existing test/host wiring.
  const provider = options.provider
    ?? ((globalThis as Record<string, unknown>)['aiProvider'] as AIProvider | undefined)
    ?? null;
  const classifier = new AIRiskClassifier(provider);
  const findings = await classifier.classify(prioritizedContext, verifiedRequirements, effectiveChanges);

  const candidate: AnalysisResult = {
    analysisId: `analysis-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    status: 'completed',
    overallRisk: overallRiskOf(findings),
    summary: `Analyzed ${context.pullRequest.key} against ${verifiedRequirements.length} requirement(s); ${findings.length} finding(s) raised for reviewer attention. No automatic approval, rejection, or merge recommendation is made.`,
    limitations: [],
    requirements: verifiedRequirements,
    findings,
  };

  // 6. Sanitize unsupported findings, finalize limitations/status, and
  // guarantee the canonical gate passes before returning.
  const sanitized = sanitizeFindings(candidate, context, verifiedRequirements, effectiveChanges);
  const finalized = finalizeAnalysis(
    { ...sanitized, overallRisk: overallRiskOf(sanitized.findings) },
    context,
  );

  const validation = validateAnalysisResult(finalized, context);
  if (validation.ok) {
    return validation.value;
  }

  console.warn('[analysis] candidate result failed canonical validation; findings omitted', {
    issues: validation.issues.length,
  });
  return {
    ...finalized,
    status: 'incomplete',
    overallRisk: 'low',
    findings: [],
    limitations: [
      ...finalized.limitations,
      'Some candidate findings were omitted because their evidence could not be verified against the retrieved context.',
    ],
  };
}
