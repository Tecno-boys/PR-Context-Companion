/**
 * Bitbucket / Pull Request integration.
 *
 * NOTE: This is a scaffold. It documents the intended Forge API surface and
 * interface contracts. It does NOT make live API calls until the real
 * Bitbucket credentials and scopes are configured (see docs/INTEGRATIONS.md).
 *
 * Forge provides Bitbucket REST API access via the fetch product API, scoped
 * by permissions in manifest.yml. The actual REST endpoints are documented
 * at https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/
 */
import type { PullRequest, Repository, PrContextInput } from '../../shared/types';

export interface BitbucketApi {
  getPullRequest(input: PrContextInput): Promise<PullRequest>;
  getRepository(repositoryId: string): Promise<Repository>;
  getChangedFiles(input: PrContextInput): Promise<{ path: string; additions: number; deletions: number; status: 'A' | 'M' | 'D' | 'R' }[]>;
  getDiff(input: PrContextInput): Promise<{ diffAvailable: boolean; diffText?: string }>;
}

/** Stub implementation that throws for now; will be wired to Forge REST API. */
export const bitbucketApi: BitbucketApi = {
  async getPullRequest(_input: PrContextInput): Promise<PullRequest> {
    throw new Error('Bitbucket integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
  async getRepository(_repositoryId: string): Promise<Repository> {
    throw new Error('Bitbucket integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
  async getChangedFiles(_input: PrContextInput): Promise<{ path: string; additions: number; deletions: number; status: 'A' | 'M' | 'D' | 'R' }[]> {
    throw new Error('Bitbucket integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
  async getDiff(_input: PrContextInput): Promise<{ diffAvailable: boolean; diffText?: string }> {
    throw new Error('Bitbucket integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
};
