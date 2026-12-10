/**
 * Analysis orchestration.
 *
 * Orchestrates the complete pipeline:
 * 1. Use caller-supplied requirements when present (the resolver passes
 *    `requirementsFromIssue` results); otherwise extract requirements from
 *    all context sources.
 * 2. Derive code changes from the supplied diff/changes, falling back to
 *    `context.diffText` and then `context.changedFiles`.
 * 3. Verify requirements against code changes (conservative: unverified
 *    never means "missing" unless the diff is complete).
 * 4. Classify risks (AI provider when configured, heuristic fallback).
 * 5. Sanitize findings so every claim traces to retrieved context, then
 *    pass the canonical resolver gate (`src/analysis/validate.ts`) so the
 *    returned `AnalysisResult` is always safe to render.
 */
import type { PrContext, Requirement, AnalysisResult, Severity } from '../shared/types';
import type { CodeChange } from './diff-analysis';
import {
  extractRequirementsFromContext,
  assessRequirementStatuses,
  deriveChanges,
} from './requirement-extraction';
import { AIRiskClassifier } from './risk-classification';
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
  // 1. Requirements: caller-supplied wins; otherwise extract from context.
  const baseRequirements = requirements.length > 0
    ? requirements
    : extractRequirementsFromContext(context);

  // 2. Changes: caller-supplied wins; otherwise derive from the context.
  const effectiveChanges = changes.length > 0 ? changes : deriveChanges(context);

  // 3. Assess requirement coverage against changed files/diff.
  const verifiedRequirements = boundRequirements(
    assessRequirementStatuses(baseRequirements, effectiveChanges, context),
  );

  // 4. Classify risks (AI provider when configured, heuristic fallback).
  // Explicit injection wins; the legacy globalThis seam remains only as a
  // backwards-compatible fallback for existing test/host wiring.
  const provider = options.provider
    ?? ((globalThis as Record<string, unknown>)['aiProvider'] as AIProvider | undefined)
    ?? null;
  const classifier = new AIRiskClassifier(provider);
  const findings = await classifier.classify(context, verifiedRequirements, effectiveChanges);

  const candidate: AnalysisResult = {
    analysisId: `analysis-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    status: 'completed',
    overallRisk: overallRiskOf(findings),
    summary: `Analyzed ${context.pullRequest.key} against ${verifiedRequirements.length} requirement(s); ${findings.length} finding(s) raised for reviewer attention. No automatic approval, rejection, or merge recommendation is made.`,
    limitations: [],
    requirements: verifiedRequirements,
    findings,
  };

  // 5. Sanitize unsupported findings, finalize limitations/status, and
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
