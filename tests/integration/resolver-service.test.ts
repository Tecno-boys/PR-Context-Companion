import { describe, expect, it, vi } from 'vitest';
import { createBitbucketApi } from '../../src/integrations/bitbucket/bitbucket';
import { createResolverService, extractPrRef, parseManualKeys } from '../../src/resolvers/service';
import type { AtlassianRoute } from '../helpers/fakes';
import { CLOUD_ID, REF, SITE_URL, fakeAtlassian, fakeBitbucket, fastPolicy, jiraIssueResponse, json } from '../helpers/fakes';

const FORGE_CONTEXT = {
  workspaceId: REF.workspaceId,
  extension: { repository: { uuid: REF.repositoryId }, pullRequest: { id: 42 } },
};

const routes: AtlassianRoute[] = [
  { match: '/rest/api/3/field', respond: () => json(200, []) },
  { match: /issue\/PAY-101$/, respond: () => json(200, jiraIssueResponse('PAY-101')) },
  { match: /remotelink$/, respond: () => json(200, []) },
  { match: '/wiki/rest/api/content/search', respond: () => json(200, { results: [] }) },
  { match: '/rest/api/3/search/jql', respond: () => json(200, { issues: [{ key: 'PAY-7', fields: { summary: 'Retry capture' } }] }) },
];

function service(options: { atlassian?: Parameters<typeof fakeAtlassian>[0]; bitbucket?: Parameters<typeof fakeBitbucket>[0]; siteUrl?: string } = {}) {
  const bitbucketTransport = fakeBitbucket(options.bitbucket);
  const atlassian = fakeAtlassian({ routes, ...options.atlassian });
  const createBitbucket = vi.fn((policy) => createBitbucketApi(bitbucketTransport, policy));
  return {
    atlassian,
    bitbucketTransport,
    createBitbucket,
    svc: createResolverService({ createBitbucket, atlassianTransport: atlassian, siteUrl: options.siteUrl, createPolicy: () => fastPolicy() }),
  };
}

describe('extractPrRef / parseManualKeys', () => {
  it('reads identity from the Forge context only', () => {
    expect(extractPrRef(FORGE_CONTEXT)).toEqual({ workspaceId: REF.workspaceId, repositoryId: REF.repositoryId, pullRequestId: '42' });
    expect(extractPrRef(undefined)).toEqual({ workspaceId: undefined, repositoryId: undefined, pullRequestId: undefined });
  });

  it('validates manual keys', () => {
    expect(parseManualKeys(undefined)).toEqual([]);
    expect(parseManualKeys([' pay-1 '])).toEqual(['PAY-1']);
    expect(() => parseManualKeys(['nope'])).toThrow();
    expect(() => parseManualKeys('PAY-1')).toThrow();
    expect(() => parseManualKeys(Array(6).fill('PAY-1'))).toThrow();
  });
});

describe('resolver service — getPrContext', () => {
  it('returns normalized context in a success envelope', async () => {
    const { svc } = service();
    const res = await svc.getPrContext(FORGE_CONTEXT, {});
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.jiraIssue?.key).toBe('PAY-101');
      expect(res.data.pullRequest.id).toBe('42');
    }
  });

  it('ignores PR identity supplied by the client', async () => {
    const seen: unknown[] = [];
    const { svc } = service({ bitbucket: { pullRequest: (ref) => { seen.push(ref); return json(200, { id: 42, title: 'PAY-101 x', destination: {}, source: {} }); } } });
    await svc.getPrContext(FORGE_CONTEXT, { workspaceId: '{evil}', repositoryId: '{evil}', pullRequestId: '999' });
    expect(seen[0]).toEqual(REF);
  });

  it('returns invalid-input for bad payloads and never touches Bitbucket', async () => {
    const { svc, bitbucketTransport } = service();
    const res = await svc.getPrContext(FORGE_CONTEXT, { manualIssueKeys: ['../etc'] });
    expect(res).toMatchObject({ ok: false, error: { code: 'invalid-input', retryable: false } });
    expect(bitbucketTransport.calls).toEqual([]);
  });

  it('returns a typed, non-sensitive error when Bitbucket denies access', async () => {
    const { svc } = service({ bitbucket: { pullRequest: () => json(403, { leaked: 'token-123' }) } });
    const res = await svc.getPrContext(FORGE_CONTEXT, {});
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain('token-123');
    if (!res.ok) expect(res.error.code).toBe('forbidden');
  });

  it('errors on a missing PR context instead of guessing', async () => {
    const { svc } = service();
    expect(await svc.getPrContext({}, {})).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
  });

  it('degrades to Bitbucket-only context when Atlassian is not connected', async () => {
    const { svc, atlassian } = service({ atlassian: { connected: false } });
    const res = await svc.getPrContext(FORGE_CONTEXT, {});
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.limitations.map((l) => l.code)).toContain('atlassian-not-connected');
    expect(atlassian.requests).toEqual([]);
  });

  it('asks for a site choice when several are accessible, and honours it', async () => {
    const sites = [
      { id: CLOUD_ID, name: 'Acme', url: SITE_URL },
      { id: 'bbbbbbbb-2222-3333-4444-cccccccccccc', name: 'Beta', url: 'https://beta.atlassian.net' },
    ];
    const ambiguous = await service({ atlassian: { sites } }).svc.getPrContext(FORGE_CONTEXT, {});
    expect(ambiguous.ok && ambiguous.data.limitations.map((l) => l.code)).toContain('atlassian-site-ambiguous');

    const chosen = await service({ atlassian: { sites } }).svc.getPrContext(FORGE_CONTEXT, { siteId: CLOUD_ID });
    expect(chosen.ok && chosen.data.jiraIssue?.key).toBe('PAY-101');

    const configured = await service({ atlassian: { sites }, siteUrl: SITE_URL }).svc.getPrContext(FORGE_CONTEXT, {});
    expect(configured.ok && configured.data.jiraIssue?.key).toBe('PAY-101');
  });
});

describe('resolver service — connection and manual selection', () => {
  it('reports not-connected, then connects and lists sites', async () => {
    const { svc, atlassian } = service({ atlassian: { connected: false } });
    expect(await svc.getAtlassianStatus({})).toEqual({ ok: true, data: { state: 'not-connected' } });
    const connected = await svc.connectAtlassian({});
    expect(atlassian.consent.requested).toBe(1);
    expect(connected).toMatchObject({ ok: true, data: { state: 'connected', selectedSiteId: CLOUD_ID, sites: [{ id: CLOUD_ID, name: 'Acme', url: SITE_URL }] } });
  });

  it('does not select a site when ambiguous', async () => {
    const sites = [
      { id: CLOUD_ID, name: 'Acme', url: SITE_URL },
      { id: 'bbbbbbbb-2222-3333-4444-cccccccccccc', name: 'Beta', url: 'https://beta.atlassian.net' },
    ];
    const res = await service({ atlassian: { sites } }).svc.getAtlassianStatus({});
    expect(res.ok && res.data.selectedSiteId).toBeUndefined();
  });

  it('bootstrap exposes capability state without any secrets', async () => {
    const boot = await service().svc.getBootstrap(FORGE_CONTEXT);
    expect(boot).toMatchObject({ product: 'bitbucket', capabilities: { pullRequestRead: true, jiraContext: 'connected', confluenceContext: 'connected', analysis: 'not-run' } });
    const off = await service({ atlassian: { connected: false } }).svc.getBootstrap({});
    expect(off).toMatchObject({ product: 'unknown', capabilities: { pullRequestRead: false, jiraContext: 'not-connected' } });
  });

  it('searchJiraIssues validates input and returns suggestions', async () => {
    const { svc } = service();
    expect(await svc.searchJiraIssues({ query: '' })).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    expect(await svc.searchJiraIssues({ query: 'retry' })).toMatchObject({ ok: true, data: [{ key: 'PAY-7' }] });
    expect(await service({ atlassian: { connected: false } }).svc.searchJiraIssues({ query: 'retry' })).toMatchObject({ ok: false, error: { code: 'not-connected' } });
  });
});

describe('resolver service — analyzePullRequest', () => {
  it('returns validated analysis that is explicitly incomplete while analysis is a scaffold or context is limited', async () => {
    const { svc } = service();
    const res = await svc.analyzePullRequest(FORGE_CONTEXT, {});
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.context.jiraIssue?.key).toBe('PAY-101');
      expect(res.data.analysis.requirements[0].sourceIds).toEqual(['PAY-101']);
      expect(res.data.analysis.status).toBe('incomplete'); // missing acceptance criteria/empty Confluence etc. are surfaced
      expect(res.data.analysis.limitations.length).toBeGreaterThan(0);
    }
  });
});