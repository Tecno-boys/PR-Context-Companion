/**
 * Shared types for PR Context Companion.
 *
 * These contracts define the shape of all data crossing the Forge
 * boundary (resolvers/functions -> frontend), so that
 * Developer 1 (backend/integrations), Developer 2 (AI analysis),
 * Developer 3 (frontend display) and Developer 4 (tests) all agree
 * on a single contract.
 */

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

/** A Bitbucket pull request. */
export interface PullRequest {
  id: string;
  key: string; // e.g. "PRJ-123"
  title: string;
  description?: string;
  state: 'OPEN' | 'MERGED' | 'DECLINED' | 'SUPERSEDED';
  createdAt: string;
  updatedAt: string;
  author: { displayName?: string; accountId?: string };
  source: { branch?: { name?: string }; targetBranch?: string };
  destination: { branch?: { name?: string } };
  reviewers?: string[];
  /** Jira keys parsed from trusted PR metadata; never inferred by an LLM. */
  linkedIssueKeys?: string[];
  changes?: { pullRequestId?: string; files?: number; additions?: number; deletions?: number };
}

/** A Bitbucket repository. */
export interface Repository {
  id: string;
  fullName: string; // "workspace/repo"
  name: string;
  project?: string;
  type: 'workspace' | 'project' | 'repo';
}

/** A Jira issue. */
export interface JiraIssue {
  id: string;
  key: string; // e.g. "PRJ-123"
  summary: string;
  description?: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' | 'REOPENED';
  priority?: { name?: string };
  type?: { name?: string };
  labels?: string[];
  assignee?: { accountId?: string; displayName?: string };
  createdAt: string;
  updatedAt: string;
  url?: string;
}

/** A Confluence document (page or blog post). */
export interface ConfluenceDocument {
  id: string;
  title: string;
  spaceKey?: string;
  format: 'page' | 'blogpost';
  body?: string;
  parent?: { id?: string; title?: string };
  url?: string;
}

/** A historical bug or issue. */
export interface HistoricalBug {
  id: string;
  key: string;
  title: string;
  status: 'OPEN' | 'CLOSED' | 'RESOLVED';
  severity?: { name?: string };
  relatedRequirement?: string;
  url?: string;
  similarity?: number; // 0..1
}

/** A requirement extracted from a Jira issue, Confluence doc or spec. */
export interface Requirement {
  id: string;
  text: string;
  source: string; // source description (Jira issue, Confluence page, ...)
  sourceIds: string[];
  acceptanceCriteria: string[];
  verified: boolean;
}

// ---------------------------------------------------------------------------
// Analysis contracts
// ---------------------------------------------------------------------------

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type Confidence = 'high' | 'medium' | 'low';

/** A single source reference for evidence. */
export interface EvidenceReference {
  type: 'diff' | 'jira' | 'confluence' | 'bitbucket' | 'historicalBug' | 'analysis';
  id?: string;
  url?: string;
  summary?: string;
  snippet?: string;
}

/** A requirement mismatch or risk finding. */
export interface RiskFinding {
  id: string;
  category: 'requirement-mismatch' | 'regression-risk' | 'missing-implementation' | 'performance' | 'security' | 'documentation';
  severity: Severity;
  confidence: Confidence;
  title: string;
  description: string;
  recommendation: string;
  reviewerQuestion: string;
  evidence: EvidenceReference[];
  sourceLinks: string[];
}

/** The structured analysis response for a pull request. */
export interface AnalysisResult {
  analysisId: string;
  status: 'completed' | 'incomplete' | 'failed';
  overallRisk: Severity;
  summary: string;
  limitations: string[];
  requirements: Requirement[];
  findings: RiskFinding[];
}

// ---------------------------------------------------------------------------
// API payload boundaries (resolvers / integration clients)
// ---------------------------------------------------------------------------

/** Raw input from a Bitbucket PR selection. */
export interface PrContextInput {
  repositoryId?: string;
  pullRequestId?: string;
  pullRequestKey?: string;
}

/** Normalized context gathered for a pull request. */
export interface PrContext {
  pullRequest: PullRequest;
  repository: Repository;
  jiraIssue?: JiraIssue;
  jiraIssues: JiraIssue[];
  confluenceDocuments: ConfluenceDocument[];
  historicalBugs: HistoricalBug[];
  changedFiles: { path: string; additions: number; deletions: number; status: 'A' | 'M' | 'D' | 'R' }[];
  diffAvailable: boolean;
  diffText?: string;
}

/** Minimal, non-sensitive context used to render the initial Forge UI shell. */
export interface PullRequestExtensionContext {
  repositoryUuid?: string;
  pullRequestId?: string;
}

/** Resolver response used before live context retrieval has been enabled. */
export interface AppBootstrap {
  product: 'bitbucket' | 'unknown';
  extension: PullRequestExtensionContext;
  capabilities: {
    pullRequestRead: boolean;
    jiraContext: 'planned' | 'unavailable';
    confluenceContext: 'planned' | 'unavailable';
    analysis: 'not-run';
  };
}
