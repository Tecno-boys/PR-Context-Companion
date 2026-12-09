import { describe, expect, it, vi } from 'vitest';
import { createApiTokenTransport, normalizeSiteUrl, readTokenConfig } from '../../src/integrations/atlassian/token-transport';
import { createAtlassianClient } from '../../src/integrations/atlassian/client';
import { fastPolicy } from '../helpers/fakes';

const CONFIG = { siteUrl: 'https://Acme.atlassian.net/', email: 'bot@example.com', apiToken: 'tok-secret-123' };
const signal = new AbortController().signal;

const fakeFetch = (status = 200, body = '{}', headers: Record<string, string> = {}) =>
  vi.fn(async () => ({
    status,
    text: async () => body,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  }));

describe('normalizeSiteUrl', () => {
  it('accepts only https://<name>.atlassian.net', () => {
    expect(normalizeSiteUrl('https://Acme.atlassian.net/')).toBe('https://acme.atlassian.net');
    expect(normalizeSiteUrl('http://acme.atlassian.net')).toBeUndefined();
    expect(normalizeSiteUrl('https://evil.example.com')).toBeUndefined();
    expect(normalizeSiteUrl('https://acme.atlassian.net.evil.com')).toBeUndefined();
    expect(normalizeSiteUrl('https://acme.atlassian.net/path')).toBeUndefined();
    expect(normalizeSiteUrl(undefined)).toBeUndefined();
  });
});

describe('createApiTokenTransport', () => {
  it('reports not connected when any setting is missing or the site is invalid', async () => {
    expect(await createApiTokenTransport({}, fakeFetch()).hasCredentials()).toBe(false);
    expect(await createApiTokenTransport({ ...CONFIG, apiToken: undefined }, fakeFetch()).hasCredentials()).toBe(false);
    expect(await createApiTokenTransport({ ...CONFIG, siteUrl: 'https://evil.example.com' }, fakeFetch()).hasCredentials()).toBe(false);
    expect(await createApiTokenTransport(CONFIG, fakeFetch()).hasCredentials()).toBe(true);
    expect(readTokenConfig({ ATLASSIAN_SITE_URL: 'x' })).toEqual({ siteUrl: 'x', email: undefined, apiToken: undefined });
  });

  it('never sends a request when not configured', async () => {
    const fetchFn = fakeFetch();
    const transport = createApiTokenTransport({}, fetchFn);
    await expect(transport.send({ method: 'GET', path: '/oauth/token/accessible-resources' }, signal)).rejects.toMatchObject({ kind: 'not-connected' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('synthesizes the single configured site without any network call', async () => {
    const fetchFn = fakeFetch();
    const res = await createApiTokenTransport(CONFIG, fetchFn).send({ method: 'GET', path: '/oauth/token/accessible-resources' }, signal);
    const [site] = JSON.parse(res.body);
    expect(site).toMatchObject({ url: 'https://acme.atlassian.net', name: 'acme.atlassian.net' });
    expect(site.id).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rewrites product paths to the site URL with Basic auth, only to the configured host', async () => {
    const fetchFn = fakeFetch(200, '{"ok":true}');
    const transport = createApiTokenTransport(CONFIG, fetchFn);
    const [site] = JSON.parse((await transport.send({ method: 'GET', path: '/oauth/token/accessible-resources' }, signal)).body);

    await transport.send({ method: 'GET', path: `/ex/jira/${site.id}/rest/api/3/issue/PAY-1`, query: { fields: 'summary', skip: undefined } }, signal);
    await transport.send({ method: 'GET', path: `/ex/confluence/${site.id}/wiki/rest/api/content/5` }, signal);
    await transport.send({ method: 'POST', path: `/ex/jira/${site.id}/rest/api/3/search/jql`, body: { jql: 'x' } }, signal);

    const calls = fetchFn.mock.calls as unknown as [string, { body?: string; headers: Record<string, string> }][];
    expect(calls[0][0]).toBe('https://acme.atlassian.net/rest/api/3/issue/PAY-1?fields=summary');
    expect(calls[1][0]).toBe('https://acme.atlassian.net/wiki/rest/api/content/5');
    expect(calls[2][1].body).toBe('{"jql":"x"}');
    expect(calls[2][1].headers['Content-Type']).toBe('application/json');
    expect(calls[0][1].headers.Authorization).toBe(`Basic ${Buffer.from('bot@example.com:tok-secret-123').toString('base64')}`);
    for (const [url] of calls) expect(new URL(url).host).toBe('acme.atlassian.net');
  });

  it('refuses paths for another site or product, so credentials cannot be sent elsewhere', async () => {
    const fetchFn = fakeFetch();
    const transport = createApiTokenTransport(CONFIG, fetchFn);
    await expect(transport.send({ method: 'GET', path: '/ex/jira/otherSite-123/rest/api/3/myself' }, signal)).rejects.toMatchObject({ kind: 'invalid-input' });
    await expect(transport.send({ method: 'GET', path: '/ex/bitbucket/x/y' }, signal)).rejects.toMatchObject({ kind: 'invalid-input' });
    await expect(transport.send({ method: 'GET', path: 'https://evil.example/steal' }, signal)).rejects.toMatchObject({ kind: 'invalid-input' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('turns Forge blocked-egress responses into a typed error without leaking the token', async () => {
    const transport = createApiTokenTransport(CONFIG, fakeFetch(403, 'blocked', { 'forge-proxy-error': 'BLOCKED_EGRESS' }));
    const [site] = JSON.parse((await transport.send({ method: 'GET', path: '/oauth/token/accessible-resources' }, signal)).body);
    const error = await transport.send({ method: 'GET', path: `/ex/jira/${site.id}/rest/api/3/myself` }, signal).catch((e) => e);
    expect(error).toMatchObject({ kind: 'forbidden', source: 'atlassian' });
    expect(error.message).not.toContain('tok-secret-123');
  });

  it('works end to end with the real Atlassian client and surfaces 401 as unauthorized', async () => {
    const fetchFn = fakeFetch(401, '{}');
    const client = createAtlassianClient(createApiTokenTransport(CONFIG, fetchFn), fastPolicy());
    expect((await client.site()).url).toBe('https://acme.atlassian.net');
    await expect(client.getJson('jira', '/rest/api/3/myself')).rejects.toMatchObject({ kind: 'unauthorized' });
  });
});