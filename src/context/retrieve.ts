/**
 * Context retrieval and normalization.
 *
 * Gathers and normalizes context for a pull request from the three
 * integration surfaces (Bitbucket, Jira, Confluence) into a single
 * `PrContext` object that feeds the analysis layer.
 */
import type { PrContextInput, PrContext, JiraIssue, ConfluenceDocument, HistoricalBug } from '../shared/types';
import { bitbucketApi } from '../integrations/bitbucket/bitbucket';
import { jiraApi } from '../integrations/jira/jira';
import { confluenceApi } from '../integrations/confluence/confluence';

/**
 * Retrieve and normalize context for a pull request.
 * Currently a scaffold: calls the (not-yet-implemented) integration APIs and
 * surfaces their errors with a clear message.
 */
export async function retrieveContext(input: PrContextInput): Promise<PrContext> {
  if (!input.repositoryId || !input.pullRequestId) {
    throw new Error('A Bitbucket repository UUID and pull request ID are required to retrieve context.');
  }

  const [pullRequest, repository] = await Promise.all([
    bitbucketApi.getPullRequest(input),
    bitbucketApi.getRepository(input.repositoryId),
  ]);

  const jiraIssues: JiraIssue[] = [];
  for (const issueKey of pullRequest.linkedIssueKeys ?? []) {
    jiraIssues.push(await jiraApi.getIssue(issueKey));
  }

  // This contract will be activated only after the cross-product connection
  // strategy has passed the documented Forge feasibility spike.
  const confluenceDocuments: ConfluenceDocument[] = await confluenceApi.searchPages(pullRequest.title);
  const historicalBugs: HistoricalBug[] = [];
  const [changedFiles, diff] = await Promise.all([
    bitbucketApi.getChangedFiles(input),
    bitbucketApi.getDiff(input),
  ]);

  return {
    pullRequest,
    repository,
    jiraIssue: jiraIssues[0],
    jiraIssues,
    confluenceDocuments,
    historicalBugs,
    changedFiles,
    ...diff,
  };
}
