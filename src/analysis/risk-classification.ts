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
    const diffUsable = context.diffAvailable && !context.diffTruncated;
    if (diffUsable) {
      for (const req of requirements) {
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

    // 3. Historical bug false positives
    const relatedBugs = matchHistoricalBugs({
      pullRequest: context.pullRequest,
      changes,
      jiraIssues: context.jiraIssues,
      requirements,
      maxResults: 5,
    });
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

    let response: ProviderResponse;
    try {
      response = await this.provider.invoke({
        system: ANALYSIS_SYSTEM_PROMPT,
        user: prompt,
        temperature: 0.2,
        maxTokens: 2000,
      });
    } catch (err) {
      console.warn('[risk] provider invoke threw:', err instanceof Error ? err.message : String(err));
      return this.heuristic.classify(context, requirements, changes);
    }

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
      if (finding.category === 'missing-implementation' && (!context.diffAvailable || context.diffTruncated)) {
        result.limitations.push(
          `Finding '${finding.title}' omitted: a missing-implementation claim is not allowed when the diff is unavailable or truncated.`,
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
