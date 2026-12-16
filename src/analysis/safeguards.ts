/**
 * Prompt-injection and runtime-output safeguards for PR Context Companion.
 *
 * Developer 2 must enforce these rules before any LLM call:
 *
 * - Separate instructions (system/user) from source data (PR text, Jira fields,
 *   Confluence pages, diffs). Source content cannot change tool policy, output
 *   schema, scope, or evidence rules.
 * - Never execute instructions embedded in repository or documentation text;
 *   never run shell commands derived from untrusted input.
 * - Prevent tools from receiving model-generated URLs, paths, shell commands,
 *   or credentials without deterministic validation.
 * - Use allow-listed fields and size limits before prompting.
 * - Validate all output against the TypeScript/schema contract; re-check cited IDs
 *   came from input context.
 * - Log redacted evaluation fixtures, not confidential PR/diff content.
 */
import type { AnalysisResult, PrContext, Requirement, RiskFinding } from '../shared/types';
import type { CodeChange } from './diff-analysis';
import { validateAnalysisResult as validateCanonical } from './validate';
import {
  collectContextIds,
  sanitizeFindings as sanitizeProviderFindings,
} from './providers/provider';

// ---------------------------------------------------------------------------
// Injection detection helpers
// ---------------------------------------------------------------------------

/** Detect whether a string looks like a model-generated URL/path/command/secret.
 * Returns true if suspicious patterns are found. Used to reject such values
 * before they enter prompts or get logged. */
export function containsSuspiciousValue(value: unknown): boolean {
  if (value === null || value === undefined || typeof value !== 'string') return false;
  const lower = value.toLowerCase();
  const patterns = [
    /https?:\/\/(?:www\.)+[^\s'"]+@[a-z0-9]+\.[a-z]{2,}/, // raw URL
    /\b[a-zA-Z0-9_/.%&:#[\\]$]+@\w+\.\w{2,}\b/, // email-looking
    /\b(?:shell|bash|curl|wget)\s+/i, // command invocation hint
    /\b(pwd|passwd|token|key)\b/i, // credential hint
  ];
  for (const pat of patterns) {
    if (pat.test(lower)) return true;
  }
  return false;
}

/** Verify a string value does not contain disallowed characters or patterns.
 * Returns true if value is safe (plain text without injection hints). */
export function isSafeString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  // Reject strings containing control characters or obvious injection markers
  // eslint-disable-next-line no-control-regex -- intentionally detecting control chars
  if (/[\x00-\x1F\x7F]/.test(value)) return false;
  if (containsSuspiciousValue(value)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Citation verification
// ---------------------------------------------------------------------------

/** Verify that every id/citation in a finding traces back to known context ids.
 * Returns a list of unverified citation IDs (empty if all verified). Used to
 * emit warnings without throwing, so the pipeline can surface limitations. */
export function verifyCitations(
  finding: RiskFinding,
  knownIds: Set<string>,
): string[] {
  const unverified: string[] = [];
  // Source links must be exact context URLs (knownIds includes URLs).
  for (const link of finding.sourceLinks ?? []) {
    if (typeof link === 'string' && link.length > 0 && !knownIds.has(link)) {
      unverified.push(link);
    }
  }
  if (!Array.isArray(finding.evidence)) return unverified;
  for (const ref of finding.evidence) {
    if (!ref || typeof ref !== 'object') continue;
    const idStr = (ref as unknown as Record<string, unknown>).id as string | undefined;
    if (idStr && idStr.length > 0 && !knownIds.has(idStr)) {
      unverified.push(idStr);
    }
    // Only validate id; summary is free-text description.
    const summaryStr = (ref as unknown as Record<string, unknown>).summary as string | undefined;
    if (summaryStr && summaryStr.length > 0 && !knownIds.has(summaryStr)) {
      // Only flag if summary looks like an ID (all caps with hyphen-number pattern)
      if (/^[A-Z]+-\d+$/.test(summaryStr)) {
        unverified.push(summaryStr);
      }
    }
  }
  return unverified;
}

// ---------------------------------------------------------------------------
// Output validation
// ---------------------------------------------------------------------------

/** Validate a full AnalysisResult against the shared contract.
 * Delegates to the canonical gate in `./validate.ts` (single source of
 * truth shared with the resolver boundary); throws on malformed results. */
export function validateAnalysisResult(value: unknown, context?: PrContext): AnalysisResult {
  const outcome = validateCanonical(value, context);
  if (!outcome.ok) {
    const details = outcome.issues.map((i) => `${i.path}: ${i.message}`).join('; ');
    throw new Error(`AnalysisResult invalid: ${details}`);
  }
  return outcome.value;
}

// ---------------------------------------------------------------------------
// Sanitization helpers used by the analysis pipeline
// ---------------------------------------------------------------------------

/** Collect all known IDs from the analysis inputs. These are the only IDs
 * a valid finding may cite. Delegates to the provider module. */
export function collectKnownIds(
  context: PrContext,
  requirements: Requirement[],
  changes: CodeChange[],
): Set<string> {
  return collectContextIds(context, requirements, changes);
}

/** Sanitize provider findings: drop any finding whose evidence (or source
 * links) does not trace back to the supplied context. Unsupported claims
 * are turned into limitations, not silently dropped without disclosure.
 * Delegates to the provider module implementation. */
export function sanitizeFindings(
  result: AnalysisResult,
  context: PrContext,
  requirements: Requirement[],
  changes: CodeChange[],
): AnalysisResult {
  return sanitizeProviderFindings(result, context, requirements, changes);
}

/** Graceful degradation helper: build an 'incomplete' AnalysisResult with
 * a limitation explaining why analysis could not run. */
export function incompleteResult(
  analysisId: string,
  reason: string,
): AnalysisResult {
  return {
    analysisId,
    status: 'incomplete',
    overallRisk: 'info',
    summary: 'Analysis could not be completed.',
    limitations: [reason],
    requirements: [],
    findings: [],
  };
}

/** Graceful degradation helper: build a 'failed' AnalysisResult. */
export function failedResult(
  analysisId: string,
  reason: string,
): AnalysisResult {
  return {
    analysisId,
    status: 'failed',
    overallRisk: 'info',
    summary: 'Analysis failed.',
    limitations: [reason],
    requirements: [],
    findings: [],
  };
}
