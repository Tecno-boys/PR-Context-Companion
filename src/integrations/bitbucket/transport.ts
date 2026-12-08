import type { RawResponse } from '../http';

/** Identifies one pull request. Values come from the Forge extension context, never from the browser. */
export interface BitbucketRef {
  workspaceId: string;
  repositoryId: string;
  pullRequestId: string;
}

/**
 * Raw read-only Bitbucket Cloud REST operations. The Forge implementation uses
 * `api.asApp().requestBitbucket(route...)`; tests supply fakes.
 * Only GET operations exist here by design: the product never mutates a PR.
 */
export interface BitbucketTransport {
  pullRequest(ref: BitbucketRef, signal: AbortSignal): Promise<RawResponse>;
  repository(ref: BitbucketRef, signal: AbortSignal): Promise<RawResponse>;
  diffstat(ref: BitbucketRef, page: number, pagelen: number, signal: AbortSignal): Promise<RawResponse>;
  diff(ref: BitbucketRef, signal: AbortSignal): Promise<RawResponse>;
  commits(ref: BitbucketRef, page: number, pagelen: number, signal: AbortSignal): Promise<RawResponse>;
}