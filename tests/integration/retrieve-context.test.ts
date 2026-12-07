import { describe, expect, it } from 'vitest';
import { retrieveContext, type ContextDeps } from '../../src/context/retrieve';
import { createAtlassianClient } from '../../src/integrations/atlassian/client';
import { createBitbucketApi } from '../../src/integrations/bitbucket/bitbucket';
import { createConfluenceApi } from '../../src/integrations/confluence/confluence';
import { IntegrationError } from '../../src/integrations/errors';
import { createJiraApi } from '../../src/integrations/jira/jira';
import type { PrContext, PrContextInput } from '../../src/shared/types';
import {
  REF, SITE_URL, adf, fakeAtlassian, fakeBitbucket, fastPolicy, jiraIssueResponse, json, samplePr, text,
  type AtlassianRoute, type FakeAtlassianOptions, type FakeBitbucketHandlers,
} from '../helpers/fakes';

const INPUT: PrContextInput = { ...REF };

const acDescription = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
    { type: 'bulletList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Retries three times' }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Logs each attempt' }] }] },
    ] },
  ],
};

const pageJson = (id: string, title: string) => ({
  id, type: 'page', title, space: { key: 'ENG' }, version: { when: '2026-11-01T00:00:00Z' },
  body: { storage: { value: `<p>${title} body</p>` } },
  _links: { base: `${SITE_URL}/wiki`, webui: `/spaces/ENG/pages/${id}` },
});

const happyRoutes: AtlassianRoute[] = [
  { match: '/rest/api/3/field', respond: () => json(200, []) },
  { match: '/rest/api/3/issue/PAY-101', respond: () => json(200, jiraIssueResponse('PAY-101', { description: acDescription })) },
  { match: '/rest/api/3/issue/PAY-101/remotelink', respond: () => json(200, [{ object: { url: `${SITE_URL}/wiki/spaces/ENG/pages/555/Design` } }]) },
  { match: '/wiki/rest/api/content/555', respond: () => json(200, pageJson('555', 'Linked design')) },
  { match: '/wiki/rest/api/content/556', respond: () => json(200, pageJson('556', 'Searched page')) },
  { match: '/wiki/rest/api/content/search', respond: () => json(200, { results: [pageJson('556', 'Searched page'), pageJson('555', 'Linked design')] }) },
  { match: '/rest/api/3/search/jql', respond: () => json(200, { issues: [
    { id: '9', key: 'PAY-9', fields: { summary: 'Payment capture retry loops forever', status: { name: 'Done', statusCategory: { key: 'done' } }, project: { key: 'PAY' }, components: [{ name: 'capture' }], labels: [] } },
  ] }) },
];

function deps(bb: FakeBitbucketHandlers = {}, atl: FakeAtlassianOptions | 'disconnected' = {}): ContextDeps {
  const bitbucket = createBitbucketApi(fakeBitbucket(bb), fastPolicy());
  const options = atl === 'disconnected' ? { connected: false } : { routes: happyRoutes, ...atl };
  const client = createAtlassianClient(fakeAtlassian(options), fastPolicy());
  return {
    bitbucket,
    atlassian: { jira: createJiraApi(client), confluence: createConfluenceApi(client), getSiteUrl: async () => (await client.site()).url },
  };
}

const codes = (ctx: PrContext) => ctx.limitations.map((l) => l.code);

describe('retrieveContext — happy path', () => {
  it('normalizes PR, Jira, Confluence and bug context with source links and no limitations that hide data', async () => {
    const ctx = await retrieveContext(INPUT, deps());

    expect(ctx.pullRequest.key).toBe('acme/payments#42');
    expect(ctx.repository.fullName).toBe('acme/payments');
    expect(ctx.changedFiles).toEqual([{ path: 'src/capture.ts', additions: 1, deletions: 0, status: 'M' }]);
    expect(ctx.diffAvailable).toBe(true);
    expect(ctx.diffTruncated).toBe(false);

    // Key found in title, branch and commit; verified by Jira.
    expect(ctx.issueKeyCandidates).toEqual([
      { key: 'PAY-101', sources: ['pr-title', 'source-branch'], status: 'verified' },
    ]);
    expect(ctx.jiraIssue?.key).toBe('PAY-101');
    expect(ctx.jiraIssue?.acceptanceCriteria).toContain('Retries three times');
    expect(ctx.jiraIssue?.url).toBe(`${SITE_URL}/browse/PAY-101`);

    // Directly linked page ranks before search hits; every doc has a source URL and a body.
    expect(ctx.confluenceDocuments.map((d) => [d.id, d.relevance])).toEqual([
      ['555', 'linked-from-jira'],
      ['556', 'mentions-issue-key'],
    ]);
    expect(ctx.confluenceDocuments.every((d) => d.url?.startsWith(SITE_URL) && d.body)).toBe(true);

    expect(ctx.historicalBugs.map((b) => b.key)).toEqual(['PAY-9']);
    expect(ctx.historicalBugs[0].url).toBe(`${SITE_URL}/browse/PAY-9`);
    expect(ctx.limitations).toEqual([]);
  });
});

describe('retrieveContext — missing or unusable source context', () => {
  it('mandatory Bitbucket failures throw typed errors rather than returning a fake PR', async () => {
    await expect(retrieveContext(INPUT, deps({ pullRequest: () => json(403, {}) }))).rejects.toMatchObject({ kind: 'forbidden', source: 'bitbucket' });
    await expect(retrieveContext(INPUT, deps({ repository: () => json(404, {}) }))).rejects.toMatchObject({ kind: 'not-found' });
    await expect(retrieveContext({ ...INPUT, pullRequestId: undefined }, deps())).rejects.toMatchObject({ kind: 'invalid-input' });
  });

  it('PR with no linked key: limitation with a manual-selection action, not an error or an invented key', async () => {
    const ctx = await retrieveContext(INPUT, deps({
      pullRequest: () => json(200, samplePr({ title: 'Refactor capture', description: 'cleanup', source: { branch: { name: 'main-cleanup' } } })),
      commits: () => json(200, { values: [{ message: 'tidy' }] }),
    }));
    expect(ctx.issueKeyCandidates).toEqual([]);
    expect(ctx.jiraIssues).toEqual([]);
    const l = ctx.limitations.find((x) => x.code === 'no-linked-issue');
    expect(l).toMatchObject({ severity: 'info', action: 'select-issue' });
  });

  it('manual issue selection is verified and taken as the primary issue', async () => {
    const ctx = await retrieveContext({ ...INPUT, manualIssueKeys: ['PAY-101'] }, deps({
      pullRequest: () => json(200, samplePr({ title: 'Refactor', source: { branch: { name: 'cleanup' } } })),
    }));
    expect(ctx.issueKeyCandidates[0]).toMatchObject({ key: 'PAY-101', sources: ['manual'], status: 'verified' });
    expect(ctx.jiraIssue?.key).toBe('PAY-101');
  });

  it('a key Jira does not know becomes a limitation, not a requirement', async () => {
    const ctx = await retrieveContext(INPUT, deps({}, { routes: [
      { match: '/rest/api/3/field', respond: () => json(200, []) },
      { match: /issue\/PAY-101$/, respond: () => json(404, {}) },
    ] }));
    expect(ctx.issueKeyCandidates[0].status).toBe('not-found-or-no-access');
    expect(ctx.jiraIssues).toEqual([]);
    expect(codes(ctx)).toContain('issue-not-found-or-no-access');
    expect(ctx.confluenceDocuments).toEqual([]);
  });

  it('a manually chosen key that is not found is a warning', async () => {
    const ctx = await retrieveContext({ ...INPUT, manualIssueKeys: ['ZZZ-1'] }, deps({}, { routes: [
      { match: '/rest/api/3/field', respond: () => json(200, []) },
      { match: /issue\/ZZZ-1$/, respond: () => json(404, {}) },
      { match: /issue\/PAY-101$/, respond: () => json(200, jiraIssueResponse('PAY-101')) },
    ] }));
    expect(ctx.limitations.find((l) => l.code === 'issue-not-found-or-no-access' && /ZZZ-1/.test(l.message))?.severity).toBe('warning');
  });

  it('Jira permission denial is reported without leaking the response', async () => {
    const ctx = await retrieveContext(INPUT, deps({}, { routes: [
      { match: '/rest/api/3/field', respond: () => json(200, []) },
      { match: /issue\/PAY-101$/, respond: () => json(403, { message: 'secret-detail' }) },
    ] }));
    expect(ctx.issueKeyCandidates[0].status).toBe('forbidden');
    const l = ctx.limitations.find((x) => x.code === 'issue-forbidden')!;
    expect(l.action).toBe('check-permissions');
    expect(JSON.stringify(ctx.limitations)).not.toContain('secret-detail');
  });

  it('unauthorized Atlassian access is one reconnect limitation and halts further Atlassian calls', async () => {
    const atlassian = fakeAtlassian({ routes: [
      { match: '/rest/api/3/field', respond: () => json(200, []) },
      { match: /issue\//, respond: () => json(401, {}) },
    ] });
    const client = createAtlassianClient(atlassian, fastPolicy());
    const ctx = await retrieveContext(INPUT, {
      bitbucket: createBitbucketApi(fakeBitbucket(), fastPolicy()),
      atlassian: { jira: createJiraApi(client), confluence: createConfluenceApi(client), getSiteUrl: async () => SITE_URL },
    });
    expect(ctx.limitations.filter((l) => l.code === 'atlassian-reauthorization-required')).toHaveLength(1);
    expect(atlassian.requests.some((r) => r.path.includes('/wiki/'))).toBe(false);
  });

  it('not connected: PR context still returns, Jira/Confluence are visibly unchecked', async () => {
    const bitbucket = createBitbucketApi(fakeBitbucket(), fastPolicy());
    const ctx = await retrieveContext(INPUT, { bitbucket, atlassianError: new IntegrationError('not-connected', 'atlassian', 'x') });
    expect(ctx.pullRequest.id).toBe('42');
    expect(ctx.issueKeyCandidates[0].status).toBe('unchecked');
    expect(ctx.limitations).toEqual([expect.objectContaining({ code: 'atlassian-not-connected', action: 'connect-atlassian' })]);
  });

  it('ambiguous site asks the reviewer to choose', async () => {
    const bitbucket = createBitbucketApi(fakeBitbucket(), fastPolicy());
    const ctx = await retrieveContext(INPUT, { bitbucket, atlassianError: new IntegrationError('ambiguous-site', 'atlassian', 'x') });
    expect(ctx.limitations[0]).toMatchObject({ code: 'atlassian-site-ambiguous', action: 'select-site' });
  });

  it('Confluence denial and Jira bug-search failure are separate limitations; Jira data survives', async () => {
    const routes = happyRoutes.map((r) =>
      r.match === '/wiki/rest/api/content/search' ? { ...r, respond: () => json(403, {}) }
      : r.match === '/rest/api/3/search/jql' ? { ...r, respond: () => json(429, {}, { retryAfterMs: 10 }) }
      : r,
    );
    const ctx = await retrieveContext(INPUT, deps({}, { routes }));
    expect(ctx.jiraIssue?.key).toBe('PAY-101');
    expect(ctx.confluenceDocuments.map((d) => d.id)).toEqual(['555']); // directly linked page still retrieved
    expect(codes(ctx)).toEqual(expect.arrayContaining(['missing-scope-or-permission', 'rate-limited']));
  });

  it('empty Confluence and bug results say "none found by this strategy", not "none exist"', async () => {
    const routes: AtlassianRoute[] = [
      { match: '/rest/api/3/field', respond: () => json(200, []) },
      { match: /issue\/PAY-101$/, respond: () => json(200, jiraIssueResponse('PAY-101', { description: adf('Short') })) },
      { match: /remotelink$/, respond: () => json(200, []) },
      { match: '/wiki/rest/api/content/search', respond: () => json(200, { results: [] }) },
      { match: '/rest/api/3/search/jql', respond: () => json(200, { issues: [] }) },
    ];
    const ctx = await retrieveContext(INPUT, deps({}, { routes }));
    expect(codes(ctx)).toEqual(expect.arrayContaining(['no-confluence-documents', 'no-historical-bugs', 'no-acceptance-criteria']));
    expect(ctx.limitations.find((l) => l.code === 'no-confluence-documents')!.message).toMatch(/does not mean/);
  });
});

describe('retrieveContext — diff handling', () => {
  it('unavailable diff: diffAvailable false with a limitation; changed files still present', async () => {
    const ctx = await retrieveContext(INPUT, deps({ diff: () => json(500, {}) }));
    expect(ctx.diffAvailable).toBe(false);
    expect(ctx.diffText).toBeUndefined();
    expect(ctx.limitations.some((l) => l.source === 'bitbucket' && l.retryable)).toBe(true);
    expect(ctx.changedFiles).toHaveLength(1);
  });

  it('diff permission failure keeps its permission code', async () => {
    const ctx = await retrieveContext(INPUT, deps({ diff: () => json(403, {}) }));
    expect(codes(ctx)).toContain('missing-scope-or-permission');
  });

  it('empty, binary-only and truncated diffs are each disclosed', async () => {
    expect(codes(await retrieveContext(INPUT, deps({ diff: () => text(200, '') })))).toContain('diff-unavailable');
    const binary = 'diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n';
    expect(codes(await retrieveContext(INPUT, deps({ diff: () => text(200, binary) })))).toContain('diff-binary-only');
    const huge = await retrieveContext(INPUT, deps({ diff: () => text(200, `@@ -1 +1 @@\n${'y'.repeat(250_000)}`) }));
    expect(huge.diffTruncated).toBe(true);
    expect(codes(huge)).toContain('diff-truncated');
  });

  it('file-list truncation is disclosed', async () => {
    const ctx = await retrieveContext(INPUT, deps({ diffstat: () => json(200, { values: [{ status: 'added', new: { path: 'f' } }], next: 'n' }) }));
    expect(ctx.changedFilesTruncated).toBe(true);
    expect(codes(ctx)).toContain('files-truncated');
  });

  it('commit lookup failure only costs key discovery from commits', async () => {
    const ctx = await retrieveContext(INPUT, deps({ commits: () => json(500, {}) }));
    expect(ctx.pullRequest.id).toBe('42');
    expect(ctx.jiraIssue?.key).toBe('PAY-101'); // still found via title/branch
    expect(ctx.limitations.some((l) => l.source === 'bitbucket')).toBe(true);
  });
});