import type { RawResponse } from '../http';

export interface AtlassianRequest {
  method: 'GET' | 'POST';
  /** Path relative to https://api.atlassian.com, already URL-safe. */
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
}

/**
 * Access to the Atlassian cloud REST gateway on behalf of the signed-in user.
 *
 * Why not requestJira/requestConfluence: a Bitbucket Forge app cannot hold
 * Jira/Confluence site scopes (see docs/INTEGRATIONS.md), so Jira and Confluence
 * are reached through Forge external authentication (OAuth 2.0 3LO) instead.
 */
export interface AtlassianTransport {
  hasCredentials(): Promise<boolean>;
  /** Starts the user consent flow; resolves true when credentials now exist. */
  requestCredentials(): Promise<boolean>;
  getAccount(): Promise<{ displayName: string } | undefined>;
  send(request: AtlassianRequest, signal: AbortSignal): Promise<RawResponse>;
}