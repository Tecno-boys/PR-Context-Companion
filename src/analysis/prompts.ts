/**
 * AI analysis prompt templates and management.
 *
 * Centralized prompts live in providers/provider.ts so there is a single
 * source of truth for system/user templates. This module re-exports them
 * under stable names while also preserving the legacy names for callers.
 */
import {
  ANALYSIS_SYSTEM_PROMPT,
  EXTRACTION_SYSTEM_PROMPT,
  buildAnalysisUserPrompt,
  buildExtractionUserPrompt,
} from './providers/provider';
import type { PrContext, Requirement } from '../shared/types';
import type { CodeChange } from './diff-analysis';

/** Canonical analysis system prompt (alias for backwards compatibility). */
export const SYSTEM_PROMPT = ANALYSIS_SYSTEM_PROMPT;

/** Build a user prompt for a single analysis run. */
export function buildUserPrompt(
  context: PrContext,
  requirements: Requirement[],
  changes: CodeChange[],
): string {
  return buildAnalysisUserPrompt({
    context,
    requirements,
    changes,
    historicalBugs: context.historicalBugs,
    confluenceDocs: context.confluenceDocuments,
  });
}

export {
  ANALYSIS_SYSTEM_PROMPT,
  EXTRACTION_SYSTEM_PROMPT,
  buildAnalysisUserPrompt,
  buildExtractionUserPrompt,
};
