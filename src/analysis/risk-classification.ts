/**
 * Risk classification and finding generation.
 *
 * Takes analyzed context and requirements to produce evidence-backed
 * risk findings with severity, confidence, and actionable recommendations.
 */
import type {
  AnalysisResult,
  PrContext,
  Requirement,
  RiskFinding,
  Severity,
  Confidence,
  EvidenceReference,
} from '../shared/types';
import type { CodeChange } from './diff-analysis';
import type { AIProvider, ProviderResponse } from './providers/provider';
import {
  ANALYSIS_SYSTEM_PROMPT,
  buildAnalysisUserPrompt,
  invokeWithRetry,
  validateAnalysisResult,
} from './providers/provider';
import { matchHistoricalBugs } from '../context/historical-bugs';
import { collectKnownIds, verifyCitations } from './safeguards';

// ---------------------------------------------------------------------------
// Finding builder
// ---------------------------------------------------------------------------

export function buildFinding(
  id: string,
  category: RiskFinding['category'],
  severity: Severity,
  confidence: Confidence,
  title: string,
  description: string,
  recommendation: string,
  reviewerQuestion: string,
  evidence: EvidenceReference[],
  sourceLinks: string[],
): RiskFinding {
  return {
    id,
    category,
    severity,
    confidence,
    title,
    description,
    recommendation,
    reviewerQuestion,
    evidence,
    sourceLinks,
  };
}

// ---------------------------------------------------------------------------
// Heuristic classifier (fallback when AI provider unavailable)
// ---------------------------------------------------------------------------

export class HeuristicRiskClassifier implements RiskClassifier {
  classify(context: PrContext, requirements: Requirement[], changes: CodeChange[]): RiskFinding[] {
    const findings: RiskFinding[] = [];

    // 1. Missing requirement implementation.
    // Absence claims are only allowed with a complete diff (mirrors the
    // canonical gate). Keyword/path non-matches are indirect evidence, so
    // confidence stays medium and the finding is phrased as a question.
    const evidenceComplete =
      context.diffAvailable && !context.diffTruncated && !context.changedFilesTruncated;
    if (evidenceComplete) {
      for (const req of requirements) {
        // Status-aware path (runAnalysis/analyzeRequirements populate it):
        // supported/not-applicable need no finding; potential_gap falls
        // through to the missing-implementation finding below;
        // needs_human_verification with related files changed becomes a
        // low-confidence verification question, never a missing claim.
        if (req.status === 'supported_by_change' || req.status === 'not_applicable' || req.status === 'potential_gap') {
          if (req.status !== 'potential_gap') continue;
          findings.push(
            buildFinding(
              `f-missing-${req.id}`,
              'missing-implementation',
              'medium',
              'medium',
              `Requirement may not be implemented: "${req.text.slice(0, 120)}"`,
              'The diff is complete and no changed file or diff hunk matches this requirement. The implementation may live under different terminology or outside the changed files, so this needs a human check rather than an automatic conclusion.',
              'Verify the implementation against the requirement and acceptance criteria.',
              'Does any changed file implement this requirement?',
              [{ type: 'analysis', id: req.id, summary: req.text.slice(0, 300), snippet: req.text.slice(0, 300) }],
              jiraUrlsFor(context, req.sourceIds),
            ),
          );
          continue;
        }
        if (req.status === 'needs_human_verification' && req.statusExplanation?.startsWith('Related file')) {
          findings.push(
            buildFinding(
              `f-verify-${req.id}`,
              'requirement-mismatch',
              'low',
              'low',
              `Requirement needs verification: "${req.text.slice(0, 120)}"`,
              'Related files changed, but the available diff does not establish whether this requirement is implemented. This is a potential gap, not proof that the implementation is incorrect.',
              'Check the changed code against the requirement and its acceptance criteria.',
              'Does the changed code implement this requirement?',
              [{ type: 'analysis', id: req.id, summary: req.text.slice(0, 300), snippet: req.text.slice(0, 300) }],
              jiraUrlsFor(context, req.sourceIds),
            ),
          );
          continue;
        }
        const hasMatchedChange = changes.some((c) => {
          const lowerPath = c.filePath.toLowerCase();
          return req.sourceIds.some((sid) => sid && lowerPath.includes(sid.toLowerCase()));
        });
        if (!hasMatchedChange && changes.length > 0) {
          findings.push(
            buildFinding(
              `f-missing-${req.id}`,
              'missing-implementation',
              'medium',
              'medium',
              `Requirement may not be implemented: "${req.text.slice(0, 120)}"`,
              'No changed file matches this requirement by path or source ID. The implementation may live under a different name, so this needs a human check rather than an automatic conclusion.',
              'Verify the implementation against the requirement and acceptance criteria.',
              'Does any changed file implement this requirement?',
              [{ type: 'analysis', id: req.id, summary: req.text.slice(0, 300), snippet: req.text.slice(0, 300) }],
              jiraUrlsFor(context, req.sourceIds),
            ),
          );
        }
      }
    }

    // 2. Regression risk: changes to files likely impacting existing behavior
    for (const change of changes) {
      const lower = change.filePath.toLowerCase();
      if (/test|config|security|api|middleware/.test(lower)) {
        findings.push(
          buildFinding(
            `f-regression-${change.filePath}`,
            'regression-risk',
            'medium',
            'medium',
            `Change to ${change.filePath} may affect existing behavior`,
            'Review test coverage and potential impact on existing code paths',
            'Review the affected code paths for regressions.',
            'Is this change covered by existing tests?',
            [{ type: 'diff', id: change.filePath, summary: `Changed file: ${change.filePath}` }],
            [],
          ),
        );
      }
    }

    // 3. Historical bug false positives.
    // Developer 1 already ranks historical bugs during context retrieval and
    // supplies them on PrContext; consume those first, then union any
    // additional matches recomputed from Jira issues (deduplicated by key).
    const matchedBugs = matchHistoricalBugs({
      pullRequest: context.pullRequest,
      changes,
      jiraIssues: context.jiraIssues,
      requirements,
      maxResults: 5,
    });
    const relatedBugs = [
      ...context.historicalBugs,
      ...matchedBugs.filter((b) => !context.historicalBugs.some((c) => c.key === b.key)),
    ];
    for (const bug of relatedBugs) {
      if (bug.status === 'CLOSED') {
        findings.push(
          buildFinding(
            `f-historical-${bug.key}`,
            'regression-risk',
            'low',
            'low',
            `PR mentions historical bug ${bug.key} which is already closed`,
            'Verify if this change reintroduces the same issue',
            `Does this change touch code related to bug ${bug.key}?`,
            'Does this change match the code areas mentioned in the historical bug?',
            [{ type: 'historicalBug', id: bug.key, summary: bug.title }],
            bug.url ? [bug.url] : [],
          ),
        );
      }
    }

    // 4. Performance risk: large file changes
    for (const change of changes) {
      if (change.additions > 500 || change.deletions > 500) {
        findings.push(
          buildFinding(
            `f-performance-${change.filePath}`,
            'performance',
            'medium',
            'medium',
            `Large change to ${change.filePath} may impact performance`,
            'Profile the change for performance implications',
            'Assess whether the change affects latency-sensitive paths.',
            'Are there tests covering the changed code paths?',
            [{ type: 'diff', id: change.filePath, summary: `Large change: +${change.additions}/-${change.deletions}` }],
            [],
          ),
        );
      }
    }

    // 5. Security-sensitive areas (path evidence only -> low confidence).
    // Combined with absence of test changes this would be stronger; alone
    // it is a prompt for closer reviewer scrutiny, not an accusation.
    const sensitive = changes.filter((c) =>
      /(auth|password|passwd|credential|secret|token|crypto|permission|session|login|oauth|jwt)/i.test(c.filePath),
    );
    for (const change of sensitive) {
      findings.push(
        buildFinding(
          `f-security-${change.filePath}`,
          'security',
          'medium',
          'low',
          `Security-sensitive area changed: ${change.filePath}`,
          'The changed path suggests authentication, credential, token, or permission handling. Path evidence alone cannot establish a vulnerability, but this area warrants closer scrutiny.',
          'Review the change for secure handling of secrets, tokens, and access control; confirm tests cover failure modes.',
          'Has this security-sensitive change been reviewed for credential handling and access-control edge cases?',
          [{ type: 'diff', id: change.filePath, summary: `Changed file: ${change.filePath}` }],
          [],
        ),
      );
    }

    // 6. Missing test evidence: source files changed but no test files.
    // Informational only — test placement conventions vary by repository.
    const sourceChanges = changes.filter((c) =>
      /\.(ts|tsx|js|jsx|py|java|go|rb|php|cs)$/i.test(c.filePath) && !/(test|spec)/i.test(c.filePath),
    );
    const testChanges = changes.filter((c) => /(test|spec)/i.test(c.filePath) && c.changeType !== 'deleted');
    if (sourceChanges.length > 0 && testChanges.length === 0) {
      findings.push(
        buildFinding(
          'f-missing-test-evidence',
          'regression-risk',
          'info',
          'low',
          'No test files changed alongside source changes',
          `Source files changed (${sourceChanges.map((c) => c.filePath).slice(0, 3).join(', ')}) but no test/spec files are in the change set. Existing tests elsewhere may still cover the behaviour.`,
          'Confirm existing automated tests cover the changed behaviour, or add tests for the new/changed logic.',
          'Are the changed code paths covered by existing tests, or should new tests be added?',
          [{ type: 'diff', id: sourceChanges[0].filePath, summary: `Changed file: ${sourceChanges[0].filePath}` }],
          [],
        ),
      );
    }

    return dedupeFindings(findings);
  }
}

// ---------------------------------------------------------------------------
// AI-powered classifier
// ---------------------------------------------------------------------------

export class AIRiskClassifier implements RiskClassifier {
  private readonly heuristic = new HeuristicRiskClassifier();

  constructor(private readonly provider: AIProvider | null) {}

  async classify(
    context: PrContext,
    requirements: Requirement[],
    changes: CodeChange[],
  ): Promise<RiskFinding[]> {
    if (!this.provider || !this.provider.capabilities().available) {
      return this.heuristic.classify(context, requirements, changes);
    }

    const prompt = buildAnalysisUserPrompt({
      context,
      requirements,
      changes,
      historicalBugs: context.historicalBugs,
      confluenceDocs: context.confluenceDocuments,
    });

    const response: ProviderResponse = await invokeWithRetry(this.provider, {
      system: ANALYSIS_SYSTEM_PROMPT,
      user: prompt,
      temperature: 0.2,
      maxTokens: 2000,
      timeoutMs: 15_000,
    }, { maxRetries: 1, backoffMs: 100 });

    if (!response.ok || !response.output) {
      console.warn('[risk] provider unavailable:', response.error ?? 'no output');
      return this.heuristic.classify(context, requirements, changes);
    }

    let result: AnalysisResult;
    try {
      result = validateAnalysisResult(response.output as unknown);
    } catch (err) {
      console.warn('[risk] invalid provider response:', err instanceof Error ? err.message : String(err));
      return this.heuristic.classify(context, requirements, changes);
    }

    // Verify citations trace to context IDs
    const knownIds = collectKnownIds(context, requirements, changes);
    const verifiedFindings: RiskFinding[] = [];
    for (const finding of result.findings) {
      if (
        finding.category === 'missing-implementation' &&
        (!context.diffAvailable || context.diffTruncated || context.changedFilesTruncated)
      ) {
        result.limitations.push(
          `Finding '${finding.title}' omitted: a missing-implementation claim is not allowed when the diff is unavailable/truncated or the changed-file list is truncated.`,
        );
        continue;
      }
      const unverified = verifyCitations(finding, knownIds);
      if (unverified.length > 0) {
        result.limitations.push(
          `Finding '${finding.title}' omitted: unverified citation ${unverified.join(', ')}.`,
        );
        continue;
      }
      verifiedFindings.push(finding);
    }

    return verifiedFindings;
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export interface RiskClassifier {
  classify(context: PrContext, requirements: Requirement[], changes: CodeChange[]): RiskFinding[] | Promise<RiskFinding[]>;
}

function jiraUrlsFor(context: PrContext, sourceIds: string[]): string[] {
  const wanted = new Set(sourceIds);
  const urls = context.jiraIssues
    .filter((i) => wanted.has(i.key) || wanted.has(i.id))
    .map((i) => i.url)
    .filter((u): u is string => typeof u === 'string' && u.length > 0);
  return [...new Set(urls)];
}

function dedupeFindings(findings: RiskFinding[]): RiskFinding[] {
  const seen = new Set<string>();
  const result: RiskFinding[] = [];
  for (const finding of findings) {
    if (!seen.has(finding.id)) {
      seen.add(finding.id);
      result.push(finding);
    }
  }
  return result;
}
