import Resolver from '@forge/resolver';
import { createBitbucketApi } from '../integrations/bitbucket/bitbucket';
import { forgeBitbucketTransport } from '../integrations/bitbucket/forge-transport';
import { forgeAtlassianTransport } from '../integrations/atlassian/forge-transport';
import { createResolverService } from './service';

/**
 * Forge resolver entry point for the Custom UI card.
 *
 * Read-only by construction: the manifest requests only Bitbucket read scopes
 * and a user-authorized, read-only Atlassian provider. No resolver here
 * approves, rejects, merges, comments on, or edits a pull request, and none
 * writes to Jira or Confluence.
 */
const service = createResolverService({
  createBitbucket: (policy) => createBitbucketApi(forgeBitbucketTransport, policy),
  atlassianTransport: forgeAtlassianTransport,
  siteUrl: process.env.ATLASSIAN_SITE_URL || undefined,
});

const resolver = new Resolver();

resolver.define('getBootstrap', ({ context }) => service.getBootstrap(context));
resolver.define('getAtlassianStatus', ({ payload }) => service.getAtlassianStatus(payload));
resolver.define('connectAtlassian', ({ payload }) => service.connectAtlassian(payload));
resolver.define('getPrContext', ({ context, payload }) => service.getPrContext(context, payload));
resolver.define('searchJiraIssues', ({ payload }) => service.searchJiraIssues(payload));
resolver.define('analyzePullRequest', ({ context, payload }) => service.analyzePullRequest(context, payload));

export const handler = resolver.getDefinitions();