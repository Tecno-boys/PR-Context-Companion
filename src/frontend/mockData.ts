import type {
  AnalysisResult,
  AppBootstrap,
  AtlassianConnectionStatus,
  JiraIssueSuggestion,
  PrAnalysisResponse,
  PrContext,
  ResolverResult,
} from '../shared/types';

export const mockBootstrap: AppBootstrap = {
  product: 'bitbucket',
  extension: {
    repositoryUuid: 'repo-1',
    pullRequestId: '1',
  },
  capabilities: {
    pullRequestRead: true,
    jiraContext: 'connected',
    confluenceContext: 'connected',
    analysis: 'not-run',
  },
};

export const mockConnectionStatus: AtlassianConnectionStatus = {
  state: 'connected',
  account: { displayName: 'Alice Reviewer' },
  sites: [{ id: 'site-acme', name: 'Acme', url: 'https://acme.atlassian.net' }],
  selectedSiteId: 'site-acme',
};

export const mockPrContext: PrContext = {
  pullRequest: {
    id: 'pr-1',
    key: 'PRJ-123',
    title: 'Add passwordless login via magic link',
    description:
      'Users must be able to log in without a password. A one-time link is sent by email and expires after 30 minutes.',
    state: 'OPEN',
    createdAt: '2026-01-01T09:00:00Z',
    updatedAt: '2026-01-02T10:30:00Z',
    author: { displayName: 'Alice', accountId: 'alice-123' },
    source: { branch: { name: 'feature/magic-link' }, targetBranch: 'main' },
    destination: { branch: { name: 'main' } },
    reviewers: ['Bob', 'Chen'],
    linkedIssueKeys: ['PRJ-123'],
    changes: { pullRequestId: '1', files: 5, additions: 182, deletions: 12 },
    url: 'https://bitbucket.org/acme/app/pull-requests/1',
  },
  repository: {
    id: 'repo-1',
    fullName: 'acme/app',
    name: 'app',
    project: 'ACME',
    type: 'repo',
  },
  jiraIssue: {
    id: 'jira-123',
    key: 'PRJ-123',
    summary: 'Add passwordless login',
    description:
      'As a user I can request a magic link and sign in without a password. Links must not be reusable.',
    status: 'IN_PROGRESS',
    statusName: 'In Progress',
    priority: { name: 'High' },
    type: { name: 'Story' },
    labels: ['auth', 'security'],
    assignee: { accountId: 'alice-123', displayName: 'Alice' },
    createdAt: '2026-01-01T08:00:00Z',
    updatedAt: '2026-01-02T08:00:00Z',
    url: 'https://acme.atlassian.net/browse/PRJ-123',
    projectKey: 'PRJ',
    components: ['Auth'],
    acceptanceCriteria:
      'Magic link is sent by email\nLink expires in 30 minutes\nUser is redirected to dashboard after login',
    acceptanceCriteriaSource: 'description-section',
    linkedIssues: [
      {
        key: 'PRJ-118',
        relationship: 'is blocked by',
        direction: 'inward',
        summary: 'Harden email delivery provider',
        statusName: 'Done',
        issueType: 'Task',
        url: 'https://acme.atlassian.net/browse/PRJ-118',
      },
    ],
    descriptionTruncated: false,
  },
  jiraIssues: [
    {
      id: 'jira-123',
      key: 'PRJ-123',
      summary: 'Add passwordless login',
      description:
        'As a user I can request a magic link and sign in without a password. Links must not be reusable.',
      status: 'IN_PROGRESS',
      statusName: 'In Progress',
      priority: { name: 'High' },
      type: { name: 'Story' },
      labels: ['auth', 'security'],
      assignee: { accountId: 'alice-123', displayName: 'Alice' },
      createdAt: '2026-01-01T08:00:00Z',
      updatedAt: '2026-01-02T08:00:00Z',
      url: 'https://acme.atlassian.net/browse/PRJ-123',
      projectKey: 'PRJ',
      components: ['Auth'],
      acceptanceCriteria:
        'Magic link is sent by email\nLink expires in 30 minutes\nUser is redirected to dashboard after login',
      acceptanceCriteriaSource: 'description-section',
      linkedIssues: [
        {
          key: 'PRJ-118',
          relationship: 'is blocked by',
          direction: 'inward',
          summary: 'Harden email delivery provider',
          statusName: 'Done',
          issueType: 'Task',
          url: 'https://acme.atlassian.net/browse/PRJ-118',
        },
      ],
      descriptionTruncated: false,
    },
  ],
  confluenceDocuments: [
    {
      id: 'conf-1',
      title: 'Auth Architecture Requirements',
      spaceKey: 'DEV',
      format: 'page',
      body: 'Passwordless login must use single-use magic links. Expiry is measured from issue time and must be enforced server-side.',
      parent: { id: 'conf-0', title: 'Architecture' },
      url: 'https://acme.atlassian.net/wiki/spaces/DEV/pages/conf-1',
      relevance: 'linked-from-jira',
      lastModified: '2026-01-01T07:00:00Z',
      bodyTruncated: false,
    },
    {
      id: 'conf-2',
      title: 'Login rate limiting notes',
      spaceKey: 'DEV',
      format: 'page',
      body: 'Verification attempts above 5 per minute per address should be rejected with a generic error.',
      url: 'https://acme.atlassian.net/wiki/spaces/DEV/pages/conf-2',
      relevance: 'keyword-match',
      lastModified: '2025-12-18T12:00:00Z',
      bodyTruncated: true,
    },
  ],
  historicalBugs: [
    {
      id: 'bug-1',
      key: 'PRJ-999',
      title: 'Magic link expiry redirect loop',
      status: 'CLOSED',
      severity: { name: 'High' },
      relatedRequirement: 'Link expires in 30 minutes',
      url: 'https://acme.atlassian.net/browse/PRJ-999',
      similarity: 0.78,
      matchReasons: ['shared terms: magic link, expiry', 'same component: Auth'],
      resolvedAt: '2025-11-02T00:00:00Z',
    },
    {
      id: 'bug-2',
      key: 'PRJ-1010',
      title: 'Verification tokens reused after refresh',
      status: 'RESOLVED',
      severity: { name: 'Medium' },
      url: 'https://acme.atlassian.net/browse/PRJ-1010',
      similarity: 0.61,
      matchReasons: ['shared terms: token, verification', 'same label: auth'],
      resolvedAt: '2025-12-05T00:00:00Z',
    },
  ],
  changedFiles: [
    { path: 'src/auth/magic-link.ts', additions: 120, deletions: 0, status: 'A' },
    { path: 'src/auth/magic-link.test.ts', additions: 48, deletions: 0, status: 'A' },
    { path: 'src/auth/routes.ts', additions: 10, deletions: 6, status: 'M' },
    { path: 'src/email/templates.ts', additions: 0, deletions: 4, status: 'M' },
    { path: 'src/legacy/token-login.ts', additions: 4, deletions: 2, status: 'R' },
  ],
  diffAvailable: true,
  diffText:
    'diff --git a/src/auth/magic-link.ts b/src/auth/magic-link.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/auth/magic-link.ts\n@@ -0,0 +1,3 @@\n+export function sendMagicLink() {}\n+export function verifyMagicLink() {}\n',
  diffTruncated: true,
  changedFilesTruncated: false,
  issueKeyCandidates: [
    { key: 'PRJ-123', sources: ['pr-title', 'source-branch'], status: 'verified' },
    { key: 'PRJ-124', sources: ['pr-description'], status: 'not-found-or-no-access' },
  ],
  limitations: [
    {
      code: 'diff-truncated',
      source: 'bitbucket',
      severity: 'warning',
      message: 'The diff was cut to the size limit. Findings treat the change as partial.',
      action: 'configure-app',
      retryable: false,
    },
    {
      code: 'results-truncated',
      source: 'confluence',
      severity: 'info',
      message: 'One Confluence page was shortened to stay within size limits.',
      retryable: true,
    },
    {
      code: 'no-historical-bugs',
      source: 'jira',
      severity: 'info',
      message: 'Only issues in the last 12 months were searched for similar bugs.',
    },
  ],
};

export const mockAnalysis: AnalysisResult = {
  analysisId: 'analysis-preview-1',
  status: 'incomplete',
  overallRisk: 'medium',
  summary:
    'The change implements magic-link login and tests. Two reviewers should verify expiry enforcement and rate limiting before approving.',
  limitations: [
    'The diff was truncated, so file-level evidence may be incomplete.',
    'Verification rate limiting has no matching change in the retrieved diff.',
  ],
  requirements: [
    {
      id: 'req-1',
      text: 'Magic link is sent by email',
      source: 'Jira PRJ-123 acceptance criteria',
      sourceIds: ['PRJ-123'],
      acceptanceCriteria: ['Magic link is sent by email'],
      verified: true,
      status: 'supported_by_change',
      statusExplanation: 'src/auth/magic-link.ts and src/email/templates.ts were changed.',
    },
    {
      id: 'req-2',
      text: 'Link expires in 30 minutes',
      source: 'Jira PRJ-123 acceptance criteria',
      sourceIds: ['PRJ-123'],
      acceptanceCriteria: ['Link expires in 30 minutes'],
      verified: false,
      status: 'needs_human_verification',
      statusExplanation:
        'Expiry logic appears in the changed file, but the configured duration could not be confirmed from the truncated diff.',
    },
    {
      id: 'req-3',
      text: 'Verification attempts are rate limited',
      source: 'Confluence: Login rate limiting notes',
      sourceIds: ['conf-2'],
      acceptanceCriteria: [],
      verified: false,
      status: 'potential_gap',
      statusExplanation:
        'No changed path or diff hunk matches rate limiting within the retrieved change list.',
    },
  ],
  findings: [
    {
      id: 'finding-1',
      category: 'requirement-mismatch',
      severity: 'high',
      confidence: 'medium',
      title: 'Expiry duration may differ from the acceptance criterion',
      description:
        'The acceptance criterion requires a 30-minute expiry, while the changed file configures a 60-minute window.',
      recommendation: 'Confirm the intended expiry before merge and align the code or the requirement.',
      reviewerQuestion: 'Should the magic link expire after 30 minutes as the requirement states?',
      evidence: [
        {
          type: 'diff',
          summary: 'src/auth/magic-link.ts',
          snippet: 'const LINK_TTL_MINUTES = 60;',
        },
        {
          type: 'jira',
          id: 'PRJ-123',
          url: 'https://acme.atlassian.net/browse/PRJ-123',
          summary: 'Acceptance criteria',
          snippet: 'Link expires in 30 minutes',
        },
      ],
      sourceLinks: [
        'https://bitbucket.org/acme/app/pull-requests/1',
        'https://acme.atlassian.net/browse/PRJ-123',
      ],
    },
    {
      id: 'finding-2',
      category: 'regression-risk',
      severity: 'medium',
      confidence: 'medium',
      title: 'Similar expiry bug was fixed previously',
      description:
        'A closed bug describes an expiry redirect loop in the same component. The new flow changes the same redirect path.',
      recommendation: 'Compare the redirect handling against the fix for PRJ-999.',
      reviewerQuestion: 'Does the expired-link path avoid the redirect loop fixed in PRJ-999?',
      evidence: [
        {
          type: 'historicalBug',
          id: 'PRJ-999',
          url: 'https://acme.atlassian.net/browse/PRJ-999',
          summary: 'Magic link expiry redirect loop',
        },
      ],
      sourceLinks: ['https://acme.atlassian.net/browse/PRJ-999'],
    },
    {
      id: 'finding-3',
      category: 'documentation',
      severity: 'low',
      confidence: 'low',
      title: 'Rate limiting decision is not reflected in the diff',
      description:
        'The Confluence notes describe a verification limit, but no matching change was retrieved. Documentation may be stale.',
      recommendation: 'Confirm whether rate limiting is in scope for this change or tracked separately.',
      reviewerQuestion: 'Is rate limiting intentionally out of scope for this pull request?',
      evidence: [
        {
          type: 'confluence',
          id: 'conf-2',
          url: 'https://acme.atlassian.net/wiki/spaces/DEV/pages/conf-2',
          summary: 'Login rate limiting notes',
        },
      ],
      sourceLinks: ['https://acme.atlassian.net/wiki/spaces/DEV/pages/conf-2'],
    },
  ],
};

export const mockAnalysisResponse: PrAnalysisResponse = {
  context: mockPrContext,
  analysis: mockAnalysis,
};

export const mockIssueSuggestions: JiraIssueSuggestion[] = [
  {
    key: 'PRJ-124',
    summary: 'Rate limit magic link verification',
    statusName: 'To Do',
    issueType: 'Task',
    url: 'https://acme.atlassian.net/browse/PRJ-124',
  },
];

export function mockResult<T>(data: T): ResolverResult<T> {
  return { ok: true, data };
}
