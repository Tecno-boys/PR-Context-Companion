/**
 * Integration index barrel files.
 *
 * Adapters are created with factories so transports can be injected
 * (Forge in production, fakes in tests). See src/resolvers/index.ts for the
 * production wiring.
 */
export { createBitbucketApi } from './integrations/bitbucket/bitbucket';
export { createJiraApi } from './integrations/jira/jira';
export { createConfluenceApi } from './integrations/confluence/confluence';
export { createAtlassianClient } from './integrations/atlassian/client';

export { retrieveContext } from './context/retrieve';
export { discoverIssueKeys } from './context/issue-keys';
export { extractRequirements, analyzeRequirements } from './analysis/requirement-extraction';
export { parseDiff, summarizeChanges } from './analysis/diff-analysis';
export { buildFinding, HeuristicRiskClassifier } from './analysis/risk-classification';
export { validateAnalysisResult, finalizeAnalysis } from './analysis/validate';
export { runAnalysis } from './analysis/index';
export * from './shared/types';