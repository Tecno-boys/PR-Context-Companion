/**
 * Context retrieval and normalization.
 *
 * Gathers Bitbucket, Jira and Confluence context for one pull request into a
 * single `PrContext`. Design rules (see docs/ARCHITECTURE.md):
 *
 * - Bitbucket PR/repository metadata is mandatory; failure to read it throws.
 * - Everything else is best-effort. A failure becomes a `ContextLimitation`,
 *   never an empty success and never fabricated data.
 * - Issue keys come only from PR metadata (title, description, branch, commit
 *   messages) or from the reviewer, and are verified against Jira.
 * - All fetches are bounded (counts, pages, characters) and truncation is
 *   recorded so the analysis layer cannot treat partial data as complete.
 */
import type {
  ConfluenceDocument,
  ContextLimitation,
  HistoricalBug,
  IssueKeyCandidate,
  JiraIssue,
  PrContext,
  PrContextInput,
} from '../shared/types';
import type { BitbucketApi } from '../integrations/bitbucket/bitbucket';
import { validateRef } from '../integrations/bitbucket/bitbucket';
import type { ConfluenceApi } from '../integrations/confluence/confluence';
import { extractPageIds } from '../integrations/confluence/confluence';
import { isIntegrationError, toLimitation } from '../integrations/errors';
import type { JiraApi } from '../integrations/jira/jira';
import { extractKeywords } from '../integrations/jira/normalize';
import { discoverIssueKeys } from './issue-keys';

export const MAX_ISSUE_LOOKUPS = 5;
export const MAX_REMOTE_LINK_ISSUES = 3;
export const MAX_DIRECT_PAGES = 5;
export const MAX_CONFLUENCE_DOCS = 6;
export const MAX_BODY_FETCHES = 3;

export interface AtlassianServices {
  jira: JiraApi;
  confluence: ConfluenceApi;
  getSiteUrl(): Promise<string>;
}

export interface ContextDeps {
  bitbucket: BitbucketApi;
  /** Present when the user has authorized Jira/Confluence access and a site was resolved. */
  atlassian?: AtlassianServices;
  /** Why `atlassian` is absent (not connected, ambiguous site, ...). */
  atlassianError?: unknown;
}

class LimitationList {
  private readonly items: ContextLimitation[] = [];
  add(limitation: ContextLimitation): void {
    const duplicate = this.items.some(
      (l) => l.code === limitation.code && l.source === limitation.source && l.message === limitation.message,
    );
    if (!duplicate) this.items.push(limitation);
  }
  toArray(): ContextLimitation[] {
    return [...this.items];
  }
}

/** Errors that make every further Jira/Confluence call pointless in this request. */
function isAtlassianFatal(error: unknown): boolean {
  return (
    isIntegrationError(error) &&
    (error.kind === 'not-connected' ||
      error.kind === 'unauthorized' ||
      error.kind === 'ambiguous-site' ||
      (error.source === 'atlassian' && error.kind !== 'rate-limited' && error.kind !== 'timeout'))
  );
}

const RELEVANCE_ORDER: Record<NonNullable<ConfluenceDocument['relevance']>, number> = {
  'linked-from-jira': 0,
  'mentions-issue-key': 1,
  'keyword-match': 2,
};

export async function retrieveContext(input: PrContextInput, deps: ContextDeps): Promise<PrContext> {
  const ref = {
    workspaceId: input.workspaceId ?? '',
    repositoryId: input.repositoryId ?? '',
    pullRequestId: input.pullRequestId ?? '',
  };
  validateRef(ref);

  const limitations = new LimitationList();

  // 1. Mandatory Bitbucket metadata. Prefer the PR's own error if both fail.
  const [prResult, repoResult] = await Promise.allSettled([
    deps.bitbucket.getPullRequest(ref),
    deps.bitbucket.getRepository(ref),
  ]);
  if (prResult.status === 'rejected') throw prResult.reason;
  if (repoResult.status === 'rejected') throw repoResult.reason;
  const pullRequest = prResult.value;
  const repository = repoResult.value;

  // 2. Best-effort PR detail. Each failure is a limitation.
  const [filesResult, diffResult, commitsResult] = await Promise.allSettled([
    deps.bitbucket.getChangedFiles(ref),
    deps.bitbucket.getDiff(ref),
    deps.bitbucket.getCommitMessages(ref),
  ]);

  let changedFiles: PrContext['changedFiles'] = [];
  let changedFilesTruncated = false;
  if (filesResult.status === 'fulfilled') {
    changedFiles = filesResult.value.files;
    changedFilesTruncated = filesResult.value.truncated;
    if (changedFilesTruncated) {
      limitations.add({
        code: 'files-truncated',
        source: 'bitbucket',
        severity: 'warning',
        message: `Only the first ${changedFiles.length} changed files were retrieved; the list is incomplete.`,
      });
    }
  } else {
    limitations.add(toLimitation(filesResult.reason, 'list changed files', 'bitbucket'));
  }

  let diffAvailable = false;
  let diffText: string | undefined;
  let diffTruncated = false;
  if (diffResult.status === 'fulfilled') {
    const diff = diffResult.value;
    diffAvailable = diff.diffAvailable;
    diffText = diff.diffText;
    diffTruncated = diff.truncated;
    if (diff.reason === 'empty') {
      limitations.add({
        code: 'diff-unavailable',
        source: 'bitbucket',
        severity: 'info',
        message: 'Bitbucket returned no textual diff for this pull request. Do not treat missing code as a missing implementation.',
      });
    } else if (diff.reason === 'binary-only') {
      limitations.add({
        code: 'diff-binary-only',
        source: 'bitbucket',
        severity: 'warning',
        message: 'The diff contains only binary changes, so code-level analysis is not possible.',
      });
    }
    if (diff.truncated) {
      limitations.add({
        code: 'diff-truncated',
        source: 'bitbucket',
        severity: 'warning',
        message: 'The diff was cut to a size limit. Analysis covers only the beginning of the change.',
      });
    }
  } else {
    const limitation = toLimitation(diffResult.reason, 'retrieve the diff', 'bitbucket');
    limitations.add({ ...limitation, code: limitation.code === 'source-unavailable' ? 'diff-unavailable' : limitation.code });
  }

  const commitMessages = commitsResult.status === 'fulfilled' ? commitsResult.value.messages : [];
  if (commitsResult.status === 'rejected') {
    limitations.add(toLimitation(commitsResult.reason, 'read commit messages for issue keys', 'bitbucket'));
  }

  // 3. Deterministic issue-key discovery, then verification against Jira.
  const discovered = discoverIssueKeys({
    title: pullRequest.title,
    description: pullRequest.description,
    sourceBranch: pullRequest.source.branch?.name,
    commitMessages,
    manualKeys: input.manualIssueKeys,
  });
  pullRequest.linkedIssueKeys = discovered.map((d) => d.key);

  const candidates: IssueKeyCandidate[] = discovered.map((d) => ({ ...d, status: 'unchecked' }));
  const jiraIssues: JiraIssue[] = [];
  let confluenceDocuments: ConfluenceDocument[] = [];
  let historicalBugs: HistoricalBug[] = [];

  if (!deps.atlassian) {
    limitations.add(
      toLimitation(
        deps.atlassianError ?? new Error('not connected'),
        'retrieve Jira and Confluence context',
        'atlassian',
      ),
    );
  } else {
    const { jira, confluence } = deps.atlassian;
    let fatal = false;

    if (candidates.length === 0) {
      limitations.add({
        code: 'no-linked-issue',
        source: 'context',
        severity: 'info',
        message: 'No Jira issue key was found in the PR title, description, source branch or commit messages. Select an issue manually to add requirements.',
        action: 'select-issue',
      });
    }

    const toLookUp = candidates.slice(0, MAX_ISSUE_LOOKUPS);
    if (candidates.length > MAX_ISSUE_LOOKUPS) {
      limitations.add({
        code: 'issue-keys-not-looked-up',
        source: 'jira',
        severity: 'info',
        message: `${candidates.length - MAX_ISSUE_LOOKUPS} additional issue keys were found but not looked up.`,
      });
    }

    const lookups = await Promise.allSettled(toLookUp.map((c) => jira.getIssue(c.key)));
    lookups.forEach((result, index) => {
      const candidate = toLookUp[index];
      if (result.status === 'fulfilled') {
        candidate.status = 'verified';
        jiraIssues.push(result.value);
        return;
      }
      const error = result.reason;
      if (isAtlassianFatal(error)) {
        fatal = true;
        limitations.add(toLimitation(error, 'retrieve Jira and Confluence context', 'atlassian'));
        return;
      }
      const manual = candidate.sources.includes('manual');
      if (isIntegrationError(error) && error.kind === 'not-found') {
        candidate.status = 'not-found-or-no-access';
        limitations.add({
          code: 'issue-not-found-or-no-access',
          source: 'jira',
          severity: manual ? 'warning' : 'info',
          message: `${candidate.key} (found in ${candidate.sources.join(', ')}) was not found in Jira or is not visible to you; it may not be a Jira issue.`,
          action: manual ? undefined : 'select-issue',
        });
      } else if (isIntegrationError(error) && error.kind === 'forbidden') {
        candidate.status = 'forbidden';
        limitations.add({
          code: 'issue-forbidden',
          source: 'jira',
          severity: 'warning',
          message: `Jira denied access to ${candidate.key}. The app authorization may lack a scope, or you may lack browse permission.`,
          action: 'check-permissions',
        });
      } else {
        candidate.status = 'error';
        limitations.add(toLimitation(error, `look up ${candidate.key}`, 'jira'));
      }
    });

    if (!fatal && jiraIssues.length > 0) {
      for (const issue of jiraIssues) {
        if (!issue.acceptanceCriteria) {
          limitations.add({
            code: 'no-acceptance-criteria',
            source: 'jira',
            severity: 'info',
            message: `${issue.key} has no acceptance criteria field or "Acceptance Criteria" section in its description. Requirements are limited to its summary and description.`,
          });
        }
      }

      const primary = jiraIssues[0];

      // 4. Confluence: Jira-linked pages first, then issue-key mentions, then keywords.
      let siteUrl = '';
      try {
        siteUrl = await deps.atlassian.getSiteUrl();
      } catch (error) {
        limitations.add(toLimitation(error, 'resolve the Atlassian site', 'atlassian'));
      }

      const linkUrlResults = await Promise.allSettled(
        jiraIssues.slice(0, MAX_REMOTE_LINK_ISSUES).map((issue) => jira.getRemoteLinkUrls(issue.key)),
      );
      const linkUrls: string[] = [];
      for (const result of linkUrlResults) {
        if (result.status === 'fulfilled') linkUrls.push(...result.value);
        else limitations.add(toLimitation(result.reason, 'read Jira links to Confluence pages', 'jira'));
      }
      const directIds = extractPageIds(linkUrls, siteUrl).slice(0, MAX_DIRECT_PAGES);

      const keywordText = extractKeywords(primary.summary, 5).join(' ');
      const [directResults, keySearch, keywordSearch] = await Promise.all([
        Promise.allSettled(directIds.map((id) => confluence.getPage(id))),
        Promise.allSettled([confluence.searchPages(primary.key, { limit: 5 })]).then((r) => r[0]),
        keywordText
          ? Promise.allSettled([confluence.searchPages(keywordText, { limit: 5 })]).then((r) => r[0])
          : Promise.resolve(undefined),
      ]);

      const docs = new Map<string, ConfluenceDocument>();
      const put = (doc: ConfluenceDocument, relevance: NonNullable<ConfluenceDocument['relevance']>) => {
        const existing = docs.get(doc.id);
        if (!existing || RELEVANCE_ORDER[relevance] < RELEVANCE_ORDER[existing.relevance ?? 'keyword-match']) {
          docs.set(doc.id, { ...existing, ...doc, body: doc.body ?? existing?.body, relevance });
        }
      };

      for (const result of directResults) {
        if (result.status === 'fulfilled') put(result.value, 'linked-from-jira');
        else limitations.add(toLimitation(result.reason, 'read a Confluence page linked from Jira', 'confluence'));
      }
      let confluenceSearchFailed = false;
      for (const [search, relevance] of [
        [keySearch, 'mentions-issue-key'],
        [keywordSearch, 'keyword-match'],
      ] as const) {
        if (!search) continue;
        if (search.status === 'fulfilled') search.value.documents.forEach((d) => put(d, relevance));
        else {
          confluenceSearchFailed = true;
          limitations.add(toLimitation(search.reason, 'search Confluence', 'confluence'));
        }
      }

      confluenceDocuments = [...docs.values()]
        .sort((a, b) => RELEVANCE_ORDER[a.relevance ?? 'keyword-match'] - RELEVANCE_ORDER[b.relevance ?? 'keyword-match'])
        .slice(0, MAX_CONFLUENCE_DOCS);

      // Fetch bodies for the best few pages that came from search (no body yet).
      const needBody = confluenceDocuments.filter((d) => d.body === undefined).slice(0, MAX_BODY_FETCHES);
      const bodies = await Promise.allSettled(needBody.map((d) => confluence.getPage(d.id)));
      bodies.forEach((result, i) => {
        if (result.status === 'fulfilled') {
          const target = confluenceDocuments.find((d) => d.id === needBody[i].id);
          if (target) {
            target.body = result.value.body;
            target.bodyTruncated = result.value.bodyTruncated;
            target.parent = target.parent ?? result.value.parent;
          }
        } else {
          limitations.add(toLimitation(result.reason, `read the body of "${needBody[i].title}"`, 'confluence'));
        }
      });

      if (confluenceDocuments.length === 0 && !confluenceSearchFailed && directResults.every((r) => r.status === 'fulfilled')) {
        limitations.add({
          code: 'no-confluence-documents',
          source: 'confluence',
          severity: 'info',
          message: 'No Confluence page was linked from Jira or found by issue key or keywords. This does not mean no design documentation exists.',
        });
      }

      // 5. Historical bugs related to the primary issue.
      try {
        const exclude = [...jiraIssues.map((i) => i.key), ...jiraIssues.flatMap((i) => (i.linkedIssues ?? []).map((l) => l.key))];
        const result = await jira.searchHistoricalBugs({ issue: primary, excludeKeys: exclude });
        historicalBugs = result.bugs;
        if (result.truncated) {
          limitations.add({
            code: 'results-truncated',
            source: 'jira',
            severity: 'info',
            message: 'Historical bug matching considered only the most recently updated matches.',
          });
        }
        if (historicalBugs.length === 0) {
          limitations.add({
            code: 'no-historical-bugs',
            source: 'jira',
            severity: 'info',
            message: 'No historical bug matched this issue by shared terms, components or labels. This does not mean none exist.',
          });
        }
      } catch (error) {
        limitations.add(toLimitation(error, 'search historical bugs', 'jira'));
      }
    }
  }

  return {
    pullRequest,
    repository,
    jiraIssue: jiraIssues[0],
    jiraIssues,
    confluenceDocuments,
    historicalBugs,
    changedFiles,
    changedFilesTruncated,
    diffAvailable,
    diffText,
    diffTruncated,
    issueKeyCandidates: candidates,
    limitations: limitations.toArray(),
  };
}