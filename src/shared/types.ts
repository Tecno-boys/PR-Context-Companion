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
  /** Link to the pull request in Bitbucket. */
  url?: string;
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
  /** The workflow status name exactly as Jira reports it (the `status` enum above is a coarse mapping). */
  statusName?: string;
  projectKey?: string;
  components?: string[];
  parentKey?: string;
  /** Plain-text acceptance criteria when a dedicated field or a description section was found. */
  acceptanceCriteria?: string;
  /** Where the acceptance criteria came from, e.g. `field:customfield_10042` or `description-section`. */
  acceptanceCriteriaSource?: string;
  linkedIssues?: JiraLinkedIssue[];
  /** True when the description was shortened to stay within size limits. */
  descriptionTruncated?: boolean;
}

/** A Jira issue linked to another issue (blocks, relates to, duplicates, ...). */
export interface JiraLinkedIssue {
  key: string;
  /** Human-readable relationship from the perspective of the parent issue, e.g. "blocks". */
  relationship: string;
  direction: 'inward' | 'outward';
  summary?: string;
  statusName?: string;
  issueType?: string;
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
  /** Why this page was selected; never imply authority a keyword match does not have. */
  relevance?: 'linked-from-jira' | 'mentions-issue-key' | 'keyword-match';
  lastModified?: string;
  /** True when `body` was shortened to stay within size limits. */
  bodyTruncated?: boolean;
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
  /** Explainable evidence for the match (shared terms, same project/component/label). */
  matchReasons?: string[];
  resolvedAt?: string;
}

/** Assessed coverage of a requirement by the PR's code changes.
 * `supported_by_change`: strong evidence (source ID in a changed path, or
 * requirement terms present in the diff). `potential_gap`: complete diff
 * with no matching evidence. `needs_human_verification`: evidence is
 * incomplete, indirect, or ambiguous — never proof of a gap.
 * `not_applicable`: the requirement's sources are unrelated to this PR. */
export type RequirementStatus =
  | 'supported_by_change'
  | 'potential_gap'
  | 'needs_human_verification'
  | 'not_applicable';

/** A requirement extracted from a Jira issue, Confluence doc or spec. */
export interface Requirement {
  id: string;
  text: string;
  source: string; // source description (Jira issue, Confluence page, ...)
  sourceIds: string[];
  acceptanceCriteria: string[];
  verified: boolean;
  /** Assessed coverage status (optional for backwards compatibility). */
  status?: RequirementStatus;
  /** Human-readable justification for `status`, citing the evidence used. */
  statusExplanation?: string;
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
  /** Bitbucket workspace UUID or slug, taken from the Forge context (never from the client). */
  workspaceId?: string;
  repositoryId?: string;
  pullRequestId?: string;
  pullRequestKey?: string;
  /** Jira keys chosen by the reviewer when automatic discovery finds none (or the wrong ones). */
  manualIssueKeys?: string[];
  /** Atlassian cloud site ID chosen by the reviewer when more than one site is accessible. */
  siteId?: string;
}

/** Where a Jira issue key candidate was found. */
export type IssueKeySource = 'pr-title' | 'pr-description' | 'source-branch' | 'commit-message' | 'manual';

/** A Jira key found deterministically in PR metadata, plus what happened when it was looked up. */
export interface IssueKeyCandidate {
  key: string;
  sources: IssueKeySource[];
  status: 'verified' | 'not-found-or-no-access' | 'forbidden' | 'unchecked' | 'error';
}

export type LimitationSource = 'bitbucket' | 'jira' | 'confluence' | 'atlassian' | 'context';

export type LimitationCode =
  | 'atlassian-not-connected'
  | 'atlassian-reauthorization-required'
  | 'atlassian-site-ambiguous'
  | 'atlassian-site-unavailable'
  | 'no-linked-issue'
  | 'issue-not-found-or-no-access'
  | 'issue-forbidden'
  | 'issue-keys-not-looked-up'
  | 'no-acceptance-criteria'
  | 'no-confluence-documents'
  | 'no-historical-bugs'
  | 'diff-unavailable'
  | 'diff-truncated'
  | 'diff-binary-only'
  | 'files-truncated'
  | 'results-truncated'
  | 'rate-limited'
  | 'timeout'
  | 'source-unavailable'
  | 'missing-scope-or-permission';

/**
 * Something the context layer could not retrieve, or retrieved only partially.
 * Limitations are first-class output: absence of data is never proof of absence of a requirement.
 * Messages are written for end users and never contain tokens, response bodies or stack traces.
 */
export interface ContextLimitation {
  code: LimitationCode;
  source: LimitationSource;
  severity: 'info' | 'warning';
  message: string;
  /** What the UI can offer the reviewer to resolve it. */
  action?: 'configure-app' | 'select-site' | 'select-issue' | 'retry' | 'check-permissions';
  retryable?: boolean;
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
  /** True when the diff text was cut to the size bound; findings must treat the diff as partial. */
  diffTruncated: boolean;
  /** True when the changed-file list was cut at the page/size bound. */
  changedFilesTruncated: boolean;
  /** Every issue key considered, where it came from, and whether Jira could confirm it. */
  issueKeyCandidates: IssueKeyCandidate[];
  /** Everything that could not be retrieved or was partial. Empty means nothing known is missing. */
  limitations: ContextLimitation[];
}

/** Failure envelope for resolvers: typed, non-sensitive, and safe to render. */
export interface ResolverError {
  code:
    | 'invalid-input'
    | 'not-connected'
    | 'unauthorized'
    | 'forbidden'
    | 'not-found'
    | 'rate-limited'
    | 'timeout'
    | 'unavailable'
    | 'bad-response'
    | 'ambiguous-site'
    | 'analysis-invalid';
  message: string;
  retryable: boolean;
  /** Correlates this failure with backend logs (`forge logs`). Safe to show to the user. */
  requestId?: string;
}

export type ResolverResult<T> = { ok: true; data: T } | { ok: false; error: ResolverError };

/** State of the user's authorization for Jira and Confluence reads. */
export interface AtlassianConnectionStatus {
  state: 'connected' | 'not-connected' | 'unavailable';
  account?: { displayName: string };
  /** Sites reachable with the granted authorization (present only when connected). */
  sites?: { id: string; name: string; url: string }[];
  /** The site that will be used, when it can be determined. */
  selectedSiteId?: string;
}

/** A Jira issue offered to the reviewer for manual selection. */
export interface JiraIssueSuggestion {
  key: string;
  summary: string;
  statusName?: string;
  issueType?: string;
  url?: string;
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
    jiraContext: 'planned' | 'unavailable' | 'not-connected' | 'connected';
    confluenceContext: 'planned' | 'unavailable' | 'not-connected' | 'connected';
    /** `heuristic` = deterministic engine only; `model-assisted` = a server-side model is configured. */
    analysis: 'not-run' | 'heuristic' | 'model-assisted';
  };
}

/** Response of the `analyzePullRequest` resolver: normalized context plus a validated analysis. */
export interface PrAnalysisResponse {
  context: PrContext;
  analysis: AnalysisResult;
}