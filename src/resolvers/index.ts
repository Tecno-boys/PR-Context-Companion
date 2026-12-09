import Resolver from '@forge/resolver';
import { createBitbucketApi } from '../integrations/bitbucket/bitbucket';
import { forgeBitbucketTransport } from '../integrations/bitbucket/forge-transport';
import { createApiTokenTransport } from '../integrations/atlassian/token-transport';
import { createResolverService } from './service';

/**
 * Forge resolver entry point for the Custom UI card.
 *
 * Read-only by construction: the manifest requests only Bitbucket read scopes
 * and a shared read-only Atlassian API token held in encrypted Forge variables. No resolver here
 * approves, rejects, merges, comments on, or edits a pull request, and none
 * writes to Jira or Confluence.
 */
const service = createResolverService({
  createBitbucket: (policy) => createBitbucketApi(forgeBitbucketTransport, policy),
  atlassianTransport: createApiTokenTransport(),
});

const resolver = new Resolver();

resolver.define('getBootstrap', ({ context }) => service.getBootstrap(context));
resolver.define('getAtlassianStatus', ({ payload }) => service.getAtlassianStatus(payload));
resolver.define('getPrContext', ({ context, payload }) => service.getPrContext(context, payload));
resolver.define('searchJiraIssues', ({ payload }) => service.searchJiraIssues(payload));
resolver.define('analyzePullRequest', ({ context, payload }) => service.analyzePullRequest(context, payload));

export const handler = resolver.getDefinitions();