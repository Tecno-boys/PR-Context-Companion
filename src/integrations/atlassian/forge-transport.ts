/**
 * Forge implementation of the Atlassian transport using external
 * authentication. The provider key and remote key must match manifest.yml.
 * Forge injects the user's OAuth token; the app never sees it.
 */
import api from '@forge/api';
import { parseRetryAfter, type RawResponse } from '../http';
import type { AtlassianRequest, AtlassianTransport } from './transport';

export const ATLASSIAN_PROVIDER_KEY = 'atlassian';
export const ATLASSIAN_REMOTE_KEY = 'atlassian-api';

const provider = () => api.asUser().withProvider(ATLASSIAN_PROVIDER_KEY, ATLASSIAN_REMOTE_KEY);

export function buildPath({ path, query }: Pick<AtlassianRequest, 'path' | 'query'>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export const forgeAtlassianTransport: AtlassianTransport = {
  hasCredentials: () => provider().hasCredentials(),
  requestCredentials: () => provider().requestCredentials(),
  async getAccount() {
    const account = await provider().getAccount();
    return account ? { displayName: account.displayName } : undefined;
  },
  async send(request, signal): Promise<RawResponse> {
    const hasBody = request.body !== undefined;
    const response = await provider().fetch(buildPath(request), {
      method: request.method,
      headers: {
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      },
      body: hasBody ? JSON.stringify(request.body) : undefined,
      signal,
    });
    return {
      status: response.status,
      body: await response.text(),
      contentType: response.headers.get('content-type') ?? undefined,
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
    };
  },
};