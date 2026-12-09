/**
 * Atlassian transport using a shared, read-only API token.
 *
 * Why this exists: Forge rejects Atlassian OAuth clients in auth providers
 * ("Atlassian credentials are not supported in auth providers"), and a
 * Bitbucket app cannot hold Jira/Confluence scopes. The remaining supported
 * route is an outbound `fetch` to the Atlassian site using HTTP Basic auth with
 * an API token held in encrypted Forge variables.
 *
 * Consequences (documented in docs/INTEGRATIONS.md): every reviewer sees what
 * the shared account can see, so that account must be a dedicated read-only
 * user. Credentials are only ever sent to the one configured *.atlassian.net
 * site; the adapters keep using the `/ex/<product>/<id>/...` paths and this
 * transport rewrites them to site URLs.
 *
 * Configuration (Forge variables):
 *   ATLASSIAN_SITE_URL   https://your-site.atlassian.net
 *   ATLASSIAN_API_EMAIL  email of the dedicated account
 *   ATLASSIAN_API_TOKEN  API token (set with `forge variables set --encrypt`)
 */
import { fetch as forgeFetch } from '@forge/api';
import { IntegrationError } from '../errors';
import { parseRetryAfter, type RawResponse } from '../http';
import type { AtlassianRequest, AtlassianTransport } from './transport';

export interface TokenConfig {
  siteUrl?: string;
  email?: string;
  apiToken?: string;
}

type FetchLike = (url: string, init: Record<string, unknown>) => Promise<{
  status: number;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
}>;

const SITE_PATTERN = /^https:\/\/[a-z0-9][a-z0-9-]*\.atlassian\.net$/;

export function readTokenConfig(env: Record<string, string | undefined> = process.env): TokenConfig {
  return {
    siteUrl: env.ATLASSIAN_SITE_URL,
    email: env.ATLASSIAN_API_EMAIL,
    apiToken: env.ATLASSIAN_API_TOKEN,
  };
}

/** Normalize and validate the site URL. Returns undefined unless it is exactly https://<name>.atlassian.net. */
export function normalizeSiteUrl(raw: string | undefined): string | undefined {
  const url = raw?.trim().replace(/\/+$/, '').toLowerCase();
  return url && SITE_PATTERN.test(url) ? url : undefined;
}

export function buildQuery(query: AtlassianRequest['query']): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

const PRODUCT_PATH = /^\/ex\/(jira|confluence)\/([A-Za-z0-9-]+)(\/.*)$/;

export function createApiTokenTransport(
  config: TokenConfig = readTokenConfig(),
  fetchFn: FetchLike = forgeFetch as unknown as FetchLike,
): AtlassianTransport {
  const siteUrl = normalizeSiteUrl(config.siteUrl);
  const configured = Boolean(siteUrl && config.email && config.apiToken);
  // A stable ID in the shape the client expects; derived from the host, not a real cloud ID.
  const siteId = siteUrl ? siteUrl.replace(/^https:\/\//, '').replace(/[^a-z0-9]/g, '-').padEnd(8, '0') : '';

  const notConfigured = () =>
    new IntegrationError('not-connected', 'atlassian', 'Atlassian credentials are not configured for this app.');

  return {
    async hasCredentials() {
      return configured;
    },
    // There is no per-user consent flow with a shared token.
    async requestCredentials() {
      return configured;
    },
    async getAccount() {
      return configured ? { displayName: 'Shared read-only Atlassian account' } : undefined;
    },
    async send(request, signal): Promise<RawResponse> {
      if (!configured || !siteUrl) throw notConfigured();

      if (request.path === '/oauth/token/accessible-resources') {
        const host = siteUrl.replace(/^https:\/\//, '');
        return {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: siteId, name: host, url: siteUrl, scopes: [] }]),
        };
      }

      const match = PRODUCT_PATH.exec(request.path);
      if (!match || match[2] !== siteId) {
        throw new IntegrationError('invalid-input', 'atlassian', 'The request targets an unsupported Atlassian path or site.');
      }

      const hasBody = request.body !== undefined;
      const authorization = `Basic ${Buffer.from(`${config.email}:${config.apiToken}`).toString('base64')}`;
      const response = await fetchFn(`${siteUrl}${match[3]}${buildQuery(request.query)}`, {
        method: request.method,
        headers: {
          Accept: 'application/json',
          Authorization: authorization,
          ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        },
        body: hasBody ? JSON.stringify(request.body) : undefined,
        signal,
      });

      // Forge does not throw for blocked egress; it returns a proxy error header.
      if (response.headers.get('forge-proxy-error')) {
        throw new IntegrationError(
          'forbidden',
          'atlassian',
          'Outbound access to the Atlassian site is not allowed by the app manifest.',
        );
      }

      return {
        status: response.status,
        body: await response.text(),
        contentType: response.headers.get('content-type') ?? undefined,
        retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
      };
    },
  };
}