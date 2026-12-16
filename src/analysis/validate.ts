/**
 * Validation of analysis output before it is returned to the UI.
 *
 * Model/provider output is untrusted. This module enforces the shared
 * `AnalysisResult` schema and the evidence-only policy from
 * docs/AI_BEHAVIOUR.md:
 *
 * - every finding carries at least one evidence reference;
 * - every cited URL and source identifier must exist in the retrieved
 *   `PrContext` (a model cannot introduce links or sources of its own);
 * - when the diff is unavailable or truncated, absence claims
 *   (`missing-implementation`) are rejected.
 *
 * Coordination note: Developer 2 owns the analysis pipeline (D2-3). This is the
 * resolver-boundary gate and can be replaced by, or composed with, their
 * schema validator without changing callers.
 */
import type { AnalysisResult, PrContext } from '../shared/types';

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationOutcome =
  | { ok: true; value: AnalysisResult }
  | { ok: false; issues: ValidationIssue[] };

const STATUSES = ['completed', 'incomplete', 'failed'];
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const CONFIDENCES = ['high', 'medium', 'low'];
const CATEGORIES = ['requirement-mismatch', 'regression-risk', 'missing-implementation', 'performance', 'security', 'documentation'];
const EVIDENCE_TYPES = ['diff', 'jira', 'confluence', 'bitbucket', 'historicalBug', 'analysis'];
const REQUIREMENT_STATUSES = ['supported_by_change', 'potential_gap', 'needs_human_verification', 'not_applicable'];

export const MAX_FINDINGS = 50;
export const MAX_TEXT_CHARS = 5_000;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);

function knownSources(context: PrContext) {
  const urls = new Set<string>();
  const jiraKeys = new Set<string>();
  const confluenceIds = new Set<string>();
  const bugKeys = new Set<string>();
  const paths = new Set(context.changedFiles.map((f) => f.path));

  if (context.pullRequest.url) urls.add(context.pullRequest.url);
  for (const issue of context.jiraIssues) {
    jiraKeys.add(issue.key);
    if (issue.url) urls.add(issue.url);
    for (const link of issue.linkedIssues ?? []) {
      jiraKeys.add(link.key);
      if (link.url) urls.add(link.url);
    }
  }
  for (const doc of context.confluenceDocuments) {
    confluenceIds.add(doc.id);
    if (doc.url) urls.add(doc.url);
  }
  for (const bug of context.historicalBugs) {
    bugKeys.add(bug.key);
    if (bug.url) urls.add(bug.url);
  }
  return { urls, jiraKeys, confluenceIds, bugKeys, paths };
}

export function validateAnalysisResult(raw: unknown, context?: PrContext): ValidationOutcome {
  const issues: ValidationIssue[] = [];
  const bad = (path: string, message: string) => issues.push({ path, message });

  if (!isObj(raw)) return { ok: false, issues: [{ path: '$', message: 'Analysis output must be an object.' }] };

  const text = (value: unknown, path: string, required = true) => {
    if (typeof value !== 'string' || (required && value.trim() === '')) bad(path, 'Must be a non-empty string.');
    else if (value.length > MAX_TEXT_CHARS) bad(path, `Must be at most ${MAX_TEXT_CHARS} characters.`);
  };
  const oneOf = (value: unknown, allowed: string[], path: string) => {
    if (typeof value !== 'string' || !allowed.includes(value)) bad(path, `Must be one of: ${allowed.join(', ')}.`);
  };
  const stringArray = (value: unknown, path: string) => {
    if (!Array.isArray(value)) { bad(path, 'Must be an array of strings.'); return; }
    value.forEach((v, i) => text(v, `${path}[${i}]`));
  };

  text(raw.analysisId, 'analysisId');
  oneOf(raw.status, STATUSES, 'status');
  oneOf(raw.overallRisk, SEVERITIES, 'overallRisk');
  text(raw.summary, 'summary');
  stringArray(raw.limitations, 'limitations');

  if (!Array.isArray(raw.requirements)) bad('requirements', 'Must be an array.');
  else {
    raw.requirements.forEach((r, i) => {
      const p = `requirements[${i}]`;
      if (!isObj(r)) { bad(p, 'Must be an object.'); return; }
      text(r.id, `${p}.id`);
      text(r.text, `${p}.text`);
      text(r.source, `${p}.source`);
      stringArray(r.sourceIds, `${p}.sourceIds`);
      stringArray(r.acceptanceCriteria, `${p}.acceptanceCriteria`);
      if (typeof r.verified !== 'boolean') bad(`${p}.verified`, 'Must be a boolean.');
      // Optional Developer 2 coverage fields: absent is backward-compatible,
      // but when present they must satisfy the shared contract exactly.
      if (r.status !== undefined) oneOf(r.status, REQUIREMENT_STATUSES, `${p}.status`);
      if (r.statusExplanation !== undefined) text(r.statusExplanation, `${p}.statusExplanation`);
    });
  }

  const known = context ? knownSources(context) : undefined;
  const absenceClaimsAllowed = context
    ? context.diffAvailable && !context.diffTruncated && !context.changedFilesTruncated
    : true;

  if (!Array.isArray(raw.findings)) bad('findings', 'Must be an array.');
  else {
    if (raw.findings.length > MAX_FINDINGS) bad('findings', `At most ${MAX_FINDINGS} findings are allowed.`);
    raw.findings.slice(0, MAX_FINDINGS).forEach((f, i) => {
      const p = `findings[${i}]`;
      if (!isObj(f)) { bad(p, 'Must be an object.'); return; }
      text(f.id, `${p}.id`);
      oneOf(f.category, CATEGORIES, `${p}.category`);
      oneOf(f.severity, SEVERITIES, `${p}.severity`);
      oneOf(f.confidence, CONFIDENCES, `${p}.confidence`);
      text(f.title, `${p}.title`);
      text(f.description, `${p}.description`);
      text(f.recommendation, `${p}.recommendation`);
      text(f.reviewerQuestion, `${p}.reviewerQuestion`);

      if (f.category === 'missing-implementation' && !absenceClaimsAllowed) {
        bad(`${p}.category`, 'A missing-implementation claim is not allowed when the diff is unavailable/truncated or the changed-file list is truncated.');
      }

      if (!Array.isArray(f.evidence) || f.evidence.length === 0) {
        bad(`${p}.evidence`, 'Every finding must cite at least one evidence reference.');
      } else {
        f.evidence.forEach((e, j) => {
          const ep = `${p}.evidence[${j}]`;
          if (!isObj(e)) { bad(ep, 'Must be an object.'); return; }
          oneOf(e.type, EVIDENCE_TYPES, `${ep}.type`);
          if (!known) return;
          if (typeof e.url === 'string' && !known.urls.has(e.url)) bad(`${ep}.url`, 'Cites a URL that is not in the retrieved context.');
          if (e.type === 'diff') {
            if (!context!.diffAvailable) bad(ep, 'Cites the diff, but no diff was retrieved.');
            if (typeof e.id === 'string' && !known.paths.has(e.id)) bad(`${ep}.id`, 'Cites a file that is not in the changed-file list.');
          }
          if (e.type === 'jira' && typeof e.id === 'string' && !known.jiraKeys.has(e.id)) bad(`${ep}.id`, 'Cites a Jira issue that was not retrieved.');
          if (e.type === 'confluence' && typeof e.id === 'string' && !known.confluenceIds.has(e.id)) bad(`${ep}.id`, 'Cites a Confluence page that was not retrieved.');
          if (e.type === 'historicalBug' && typeof e.id === 'string' && !known.bugKeys.has(e.id)) bad(`${ep}.id`, 'Cites a historical bug that was not retrieved.');
        });
      }

      if (!Array.isArray(f.sourceLinks)) bad(`${p}.sourceLinks`, 'Must be an array of URLs.');
      else {
        f.sourceLinks.forEach((link, j) => {
          if (typeof link !== 'string') { bad(`${p}.sourceLinks[${j}]`, 'Must be a string.'); return; }
          if (known && !known.urls.has(link)) bad(`${p}.sourceLinks[${j}]`, 'Cites a URL that is not in the retrieved context.');
        });
      }
    });
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: raw as unknown as AnalysisResult };
}

/**
 * Make sure the result never overstates completeness: unavailable, truncated or
 * limited source material forces `incomplete`, and every context limitation is
 * surfaced in `limitations`.
 */
export function finalizeAnalysis(result: AnalysisResult, context: PrContext): AnalysisResult {
  const limitations = [...result.limitations];
  for (const l of context.limitations) {
    if (!limitations.includes(l.message)) limitations.push(l.message);
  }
  const noRequirements = result.requirements.length === 0;
  if (noRequirements) {
    const message = 'No requirements were retrieved, so the pull request could not be compared against an intended behaviour.';
    if (!limitations.includes(message)) limitations.push(message);
  }
  // Requirements with no acceptance criteria give the analysis little concrete to compare against.
  const noCriteria = !noRequirements && result.requirements.every((r) => r.acceptanceCriteria.length === 0);
  if (noCriteria) {
    const message = 'None of the retrieved requirements has acceptance criteria, so the comparison basis is limited to summaries and descriptions.';
    if (!limitations.includes(message)) limitations.push(message);
  }
  const incompleteContext =
    noCriteria || !context.diffAvailable || context.diffTruncated || context.changedFilesTruncated || noRequirements ||
    context.limitations.some((l) => l.severity === 'warning');
  return {
    ...result,
    status: result.status === 'completed' && incompleteContext ? 'incomplete' : result.status,
    limitations,
  };
}