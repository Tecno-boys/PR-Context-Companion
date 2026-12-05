import Resolver from '@forge/resolver';
import type { AppBootstrap, PullRequestExtensionContext } from '../shared/types';

/**
 * Forge resolver entry point for the Custom UI card. The initial foundation
 * deliberately returns only extension metadata: it performs no mutable
 * Bitbucket action and makes no claim that Jira or Confluence is connected.
 */
const resolver = new Resolver();

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
}

resolver.define('getBootstrap', async ({ context }): Promise<AppBootstrap> => {
  const contextRecord = asRecord(context);
  const extension = asRecord(contextRecord.extension);
  const repository = asRecord(extension.repository);
  const pullRequest = asRecord(extension.pullRequest);
  const extensionContext: PullRequestExtensionContext = {
    repositoryUuid: asOptionalString(repository.uuid),
    pullRequestId: asOptionalString(pullRequest.id),
  };

  return {
    product: extensionContext.pullRequestId ? 'bitbucket' : 'unknown',
    extension: extensionContext,
    capabilities: {
      pullRequestRead: Boolean(extensionContext.pullRequestId && extensionContext.repositoryUuid),
      jiraContext: 'unavailable',
      confluenceContext: 'unavailable',
      analysis: 'not-run',
    },
  };
});

export const handler = resolver.getDefinitions();
