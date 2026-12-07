/**
 * Atlassian cloud client: connection check, site (cloudId) selection, and
 * JSON calls routed to Jira or Confluence on the selected site.
 */
import { IntegrationError } from '../errors';
import { DEFAULT_POLICY, parseJsonBody, requestWithPolicy, type RequestPolicy } from '../http';
import type { AtlassianTransport } from './transport';

export interface AtlassianSite {
  id: string;
  name: string;
  url: string;
  scopes: string[];
}

export type AtlassianProduct = 'jira' | 'confluence';

export interface AtlassianClient {
  listSites(): Promise<AtlassianSite[]>;
  /** The site all Jira/Confluence calls use. Throws `ambiguous-site` when it cannot be chosen safely. */
  site(): Promise<AtlassianSite>;
  getJson<T>(product: AtlassianProduct, path: string, query?: Record<string, string | number | undefined>): Promise<T>;
  postJson<T>(product: AtlassianProduct, path: string, body: unknown): Promise<T>;
}

export interface SitePreference {
  /** From the reviewer's explicit choice. */
  siteId?: string;
  /** From the non-secret `ATLASSIAN_SITE_URL` configuration, e.g. https://acme.atlassian.net */
  siteUrl?: string;
}

const normalizeUrl = (url: string) => url.trim().replace(/\/+$/, '').toLowerCase();

export function selectSite(sites: AtlassianSite[], preference: SitePreference = {}): AtlassianSite {
  if (sites.length === 0) {
    throw new IntegrationError('forbidden', 'atlassian', 'No Atlassian site is accessible with the granted authorization.');
  }
  if (preference.siteId) {
    const byId = sites.find((s) => s.id === preference.siteId);
    if (byId) return byId;
    throw new IntegrationError('invalid-input', 'atlassian', 'The selected Atlassian site is not accessible.');
  }
  if (preference.siteUrl) {
    const wanted = normalizeUrl(preference.siteUrl);
    const byUrl = sites.find((s) => normalizeUrl(s.url) === wanted);
    if (byUrl) return byUrl;
    throw new IntegrationError('invalid-input', 'atlassian', 'The configured Atlassian site is not accessible with this authorization.');
  }
  if (sites.length === 1) return sites[0];
  throw new IntegrationError('ambiguous-site', 'atlassian', 'More than one Atlassian site is accessible.');
}

const SAFE_CLOUD_ID = /^[A-Za-z0-9-]{8,64}$/;

export function createAtlassianClient(
  transport: AtlassianTransport,
  policy: RequestPolicy = DEFAULT_POLICY,
  preference: SitePreference = {},
): AtlassianClient {
  let connected = false;
  let sitesPromise: Promise<AtlassianSite[]> | undefined;
  let sitePromise: Promise<AtlassianSite> | undefined;

  async function ensureConnected(): Promise<void> {
    if (connected) return;
    if (!(await transport.hasCredentials())) {
      throw new IntegrationError('not-connected', 'atlassian', 'The user has not authorized Jira and Confluence access.');
    }
    connected = true;
  }

  async function listSites(): Promise<AtlassianSite[]> {
    sitesPromise ??= (async () => {
      await ensureConnected();
      const response = await requestWithPolicy(
        'atlassian',
        (signal) => transport.send({ method: 'GET', path: '/oauth/token/accessible-resources' }, signal),
        policy,
      );
      const raw = parseJsonBody<unknown>('atlassian', response);
      if (!Array.isArray(raw)) {
        throw new IntegrationError('bad-response', 'atlassian', 'The site list was not in the expected format.');
      }
      return raw
        .map((item) => (item ?? {}) as Record<string, unknown>)
        .filter((item) => typeof item.id === 'string' && SAFE_CLOUD_ID.test(item.id as string))
        .map((item) => ({
          id: item.id as string,
          name: typeof item.name === 'string' ? item.name : String(item.id),
          url: typeof item.url === 'string' ? item.url : '',
          scopes: Array.isArray(item.scopes) ? item.scopes.filter((s): s is string => typeof s === 'string') : [],
        }));
    })();
    // A failed lookup must not be cached, or a retry in the same invocation could never succeed.
    sitesPromise.catch(() => {
      sitesPromise = undefined;
    });
    return sitesPromise;
  }

  function site(): Promise<AtlassianSite> {
    sitePromise ??= listSites().then((sites) => selectSite(sites, preference));
    sitePromise.catch(() => {
      sitePromise = undefined;
    });
    return sitePromise;
  }

  async function request<T>(
    product: AtlassianProduct,
    method: 'GET' | 'POST',
    path: string,
    query?: Record<string, string | number | undefined>,
    body?: unknown,
  ): Promise<T> {
    const { id } = await site();
    const source = product;
    const response = await requestWithPolicy(
      source,
      (signal) => transport.send({ method, path: `/ex/${product}/${id}${path}`, query, body }, signal),
      policy,
    );
    return parseJsonBody<T>(source, response);
  }

  return {
    listSites,
    site,
    getJson: (product, path, query) => request(product, 'GET', path, query),
    postJson: (product, path, body) => request(product, 'POST', path, undefined, body),
  };
}