import type { RawResponse } from '../http';

export interface AtlassianRequest {
  method: 'GET' | 'POST';
  /** Path relative to https://api.atlassian.com, already URL-safe. */
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
}

/**
 * Access to Jira and Confluence on one Atlassian site.
 *
 * The production implementation (`token-transport.ts`) uses a shared read-only
 * API token, because a Bitbucket Forge app cannot hold Jira/Confluence scopes
 * and Forge rejects Atlassian OAuth clients. Paths use the Atlassian gateway
 * shape (`/ex/<product>/<siteId>/...`); the transport maps them to the site.
 */
export interface AtlassianTransport {
  hasCredentials(): Promise<boolean>;
  /** No consent flow exists with a shared token; resolves whether credentials are configured. */
  requestCredentials(): Promise<boolean>;
  getAccount(): Promise<{ displayName: string } | undefined>;
  send(request: AtlassianRequest, signal: AbortSignal): Promise<RawResponse>;
}