/**
 * Risk classification and finding generation.
 *
 * Takes analyzed context and requirements to produce evidence-backed
 * risk findings with severity, confidence, and actionable recommendations.
 */
import {
  RiskFinding,
  Severity,
  Confidence,
  EvidenceReference,
  Requirement,
  PrContext,
} from '../shared/types';
import type { CodeChange } from './diff-analysis';

export interface RiskClassifier {
  classify(context: PrContext, requirements: Requirement[], changes: CodeChange[]): RiskFinding[];
}

/** Simple heuristic classifier (placeholder for AI-based analysis). */
export class HeuristicRiskClassifier implements RiskClassifier {
  classify(_context: PrContext, _requirements: Requirement[], _changes: CodeChange[]): RiskFinding[] {
    return [];
  }
}

/** Build a finding from components. */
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
  sourceLinks: string[]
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
