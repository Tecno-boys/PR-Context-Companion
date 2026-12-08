/**
 * Forge implementation of the Bitbucket transport.
 *
 * - `api.asApp()` uses the app's own permissions (manifest scopes
 *   `read:pullrequest:bitbucket`, `read:repository:bitbucket`).
 * - Every path goes through the `route` tagged template, which URL-encodes
 *   interpolated values so untrusted ids cannot alter the request path.
 */
import api, { route } from '@forge/api';
import type { Response as ForgeResponse } from '@forge/api';
import { parseRetryAfter, type RawResponse } from '../http';
import type { BitbucketRef, BitbucketTransport } from './transport';

async function toRaw(response: ForgeResponse): Promise<RawResponse> {
  return {
    status: response.status,
    body: await response.text(),
    contentType: response.headers.get('content-type') ?? undefined,
    retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
  };
}

const JSON_HEADERS = { Accept: 'application/json' };

export const forgeBitbucketTransport: BitbucketTransport = {
  async pullRequest({ workspaceId, repositoryId, pullRequestId }: BitbucketRef, signal) {
    return toRaw(
      await api.asApp().requestBitbucket(route`/2.0/repositories/${workspaceId}/${repositoryId}/pullrequests/${pullRequestId}`, {
        headers: JSON_HEADERS,
        signal,
      }),
    );
  },
  async repository({ workspaceId, repositoryId }, signal) {
    return toRaw(
      await api.asApp().requestBitbucket(route`/2.0/repositories/${workspaceId}/${repositoryId}`, {
        headers: JSON_HEADERS,
        signal,
      }),
    );
  },
  async diffstat({ workspaceId, repositoryId, pullRequestId }, page, pagelen, signal) {
    return toRaw(
      await api
        .asApp()
        .requestBitbucket(
          route`/2.0/repositories/${workspaceId}/${repositoryId}/pullrequests/${pullRequestId}/diffstat?pagelen=${pagelen}&page=${page}`,
          { headers: JSON_HEADERS, signal },
        ),
    );
  },
  async diff({ workspaceId, repositoryId, pullRequestId }, signal) {
    // Returns text/plain; Bitbucket may redirect to a spec-based diff URL.
    return toRaw(
      await api.asApp().requestBitbucket(route`/2.0/repositories/${workspaceId}/${repositoryId}/pullrequests/${pullRequestId}/diff`, {
        headers: { Accept: 'text/plain' },
        signal,
      }),
    );
  },
  async commits({ workspaceId, repositoryId, pullRequestId }, page, pagelen, signal) {
    return toRaw(
      await api
        .asApp()
        .requestBitbucket(
          route`/2.0/repositories/${workspaceId}/${repositoryId}/pullrequests/${pullRequestId}/commits?pagelen=${pagelen}&page=${page}`,
          { headers: JSON_HEADERS, signal },
        ),
    );
  },
};