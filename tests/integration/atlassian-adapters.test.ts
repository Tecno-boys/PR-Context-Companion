import { describe, expect, it } from 'vitest';
import { createAtlassianClient, selectSite } from '../../src/integrations/atlassian/client';
import { buildTextCql, createConfluenceApi, extractPageIds } from '../../src/integrations/confluence/confluence';
import { createJiraApi } from '../../src/integrations/jira/jira';
import { CLOUD_ID, SITE_URL, adf, fakeAtlassian, fastPolicy, jiraIssueResponse, json } from '../helpers/fakes';

const setup = (options = {}) => {
  const transport = fakeAtlassian(options);
  const client = createAtlassianClient(transport, fastPolicy());
  return { transport, client, jira: createJiraApi(client), confluence: createConfluenceApi(client) };
};

describe('Atlassian client and site selection', () => {
  it('throws not-connected without sending any product request', async () => {
    const { transport, client } = setup({ connected: false });
    await expect(client.site()).rejects.toMatchObject({ kind: 'not-connected' });
    expect(transport.requests).toEqual([]);
  });

  it('selects the only site, honours explicit choice or configured URL, and refuses to guess among many', () => {
    const a = { id: 'aaaaaaaa-1', name: 'A', url: 'https://a.atlassian.net', scopes: [] };
    const b = { id: 'bbbbbbbb-2', name: 'B', url: 'https://b.atlassian.net/', scopes: [] };
    expect(selectSite([a])).toBe(a);
    expect(selectSite([a, b], { siteId: 'bbbbbbbb-2' })).toBe(b);
    expect(selectSite([a, b], { siteUrl: 'https://B.atlassian.net' })).toBe(b);
    expect(() => selectSite([a, b])).toThrowError(expect.objectContaining({ kind: 'ambiguous-site' }));
    expect(() => selectSite([a], { siteId: 'cccccccc-3' })).toThrowError(expect.objectContaining({ kind: 'invalid-input' }));
    expect(() => selectSite([])).toThrowError(expect.objectContaining({ kind: 'forbidden' }));
  });

  it('routes calls to the selected cloud ID and drops sites with malformed IDs', async () => {
    const { transport, client } = setup({
      sites: [
        { id: CLOUD_ID, name: 'Acme', url: SITE_URL },
        { id: '../evil', name: 'Evil', url: 'https://evil.example' },
      ],
      routes: [{ match: '/rest/api/3/ping', respond: () => json(200, { ok: 1 }) }],
    });
    await client.getJson('jira', '/rest/api/3/ping');
    expect(transport.requests.at(-1)?.path).toBe(`/ex/jira/${CLOUD_ID}/rest/api/3/ping`);
  });
});

describe('Jira adapter', () => {
  const fieldsRoute = {
    match: '/rest/api/3/field',
    respond: () => json(200, [
      { id: 'customfield_10042', name: 'Acceptance Criteria', custom: true },
      { id: 'customfield_10099', name: 'Acceptance Criteria (old)', custom: false },
    ]),
  };

  it('maps an issue, reading acceptance criteria from the discovered custom field', async () => {
    const { jira, transport } = setup({
      routes: [
        fieldsRoute,
        {
          match: '/rest/api/3/issue/PAY-101',
          respond: () =>
            json(200, jiraIssueResponse('PAY-101', {
              customfield_10042: adf('Retries three times'),
              issuelinks: [{ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { key: 'PAY-200', fields: { summary: 'Settlement', status: { name: 'Open' } } } }],
            })),
        },
      ],
    });
    const issue = await jira.getIssue('PAY-101');
    expect(issue).toMatchObject({
      key: 'PAY-101',
      summary: 'Retry failed payment captures',
      status: 'IN_PROGRESS',
      statusName: 'In Progress',
      projectKey: 'PAY',
      components: ['capture'],
      acceptanceCriteria: 'Retries three times',
      acceptanceCriteriaSource: 'field:customfield_10042',
      url: `${SITE_URL}/browse/PAY-101`,
    });
    expect(issue.linkedIssues).toEqual([
      expect.objectContaining({ key: 'PAY-200', relationship: 'blocks', direction: 'outward', url: `${SITE_URL}/browse/PAY-200` }),
    ]);
    const issueRequest = transport.requests.find((r) => r.path.includes('/issue/PAY-101'))!;
    expect(issueRequest.query?.fields).toContain('customfield_10042');
  });

  it('falls back to a description section when no custom field exists', async () => {
    const description = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Works offline' }] }] }] },
    ] };
    const { jira } = setup({ routes: [
      { match: '/rest/api/3/field', respond: () => json(403, {}) }, // discovery failure degrades gracefully
      { match: '/rest/api/3/issue/PAY-101', respond: () => json(200, jiraIssueResponse('PAY-101', { description })) },
    ] });
    const issue = await jira.getIssue('PAY-101');
    expect(issue.acceptanceCriteriaSource).toBe('description-section');
    expect(issue.acceptanceCriteria).toBe('- Works offline');
  });

  it('refuses invalid keys and surfaces not-found / forbidden', async () => {
    const { jira } = setup({ routes: [
      fieldsRoute,
      { match: '/rest/api/3/issue/PAY-404', respond: () => json(404, {}) },
      { match: '/rest/api/3/issue/PAY-403', respond: () => json(403, {}) },
    ] });
    await expect(jira.getIssue('../../myself')).rejects.toMatchObject({ kind: 'invalid-input' });
    await expect(jira.getIssue('PAY-404')).rejects.toMatchObject({ kind: 'not-found', source: 'jira' });
    await expect(jira.getIssue('PAY-403')).rejects.toMatchObject({ kind: 'forbidden' });
  });

  it('ranks historical bugs with explainable reasons, excluding the issue and unrelated bugs', async () => {
    let jqlSeen = '';
    const { jira } = setup({ routes: [{
      match: '/rest/api/3/search/jql',
      respond: (req: { body?: unknown }) => {
        jqlSeen = (req.body as { jql: string }).jql;
        return json(200, { issues: [
          { id: '1', key: 'PAY-9', fields: { summary: 'Payment capture retry loops forever', status: { name: 'Done', statusCategory: { key: 'done' } }, priority: { name: 'Critical' }, project: { key: 'PAY' }, components: [{ name: 'capture' }], labels: [], resolutiondate: '2026-06-01T00:00:00Z' } },
          { id: '2', key: 'UI-4', fields: { summary: 'Dark theme button colour', status: { name: 'Open', statusCategory: { key: 'new' } }, project: { key: 'UI' }, components: [], labels: [] } },
        ] });
      },
    }] });
    const issue = { key: 'PAY-101', summary: 'Retry failed payment captures', projectKey: 'PAY', labels: ['payments'], components: ['capture'] };
    const { bugs, truncated } = await jira.searchHistoricalBugs({ issue, excludeKeys: ['PAY-102'] });
    expect(truncated).toBe(false);
    expect(jqlSeen).toContain('issuetype = Bug');
    expect(jqlSeen).toContain('key NOT IN ("PAY-101","PAY-102")');
    expect(bugs.map((b) => b.key)).toEqual(['PAY-9']);
    expect(bugs[0]).toMatchObject({ status: 'RESOLVED', severity: { name: 'Critical' }, relatedRequirement: 'PAY-101', url: `${SITE_URL}/browse/PAY-9` });
    expect(bugs[0].matchReasons?.length).toBeGreaterThan(0);
  });

  it('pages historical bug search and reports truncation', async () => {
    let calls = 0;
    const { jira } = setup({ routes: [{ match: '/rest/api/3/search/jql', respond: () => { calls += 1; return json(200, { issues: [], nextPageToken: `t${calls}` }); } }] });
    const result = await jira.searchHistoricalBugs({ issue: { key: 'PAY-1', summary: 'Retry captures', labels: [], components: [] } });
    expect(calls).toBe(2);
    expect(result.truncated).toBe(true);
  });

  it('does not query Jira when there are no usable search terms', async () => {
    const { jira, transport } = setup();
    const r = await jira.searchHistoricalBugs({ issue: { key: 'PAY-1', summary: 'a b', labels: [], components: [] } });
    expect(r).toEqual({ bugs: [], truncated: false });
    expect(transport.requests.some((x) => x.path.includes('/search/jql'))).toBe(false);
  });

  it('supports manual selection by key and by text, and neutralizes JQL injection', async () => {
    let jql = '';
    const { jira } = setup({ routes: [
      { match: '/rest/api/3/issue/PAY-7', respond: () => json(200, jiraIssueResponse('PAY-7')) },
      { match: '/rest/api/3/search/jql', respond: (req: { body?: unknown }) => { jql = (req.body as { jql: string }).jql; return json(200, { issues: [{ key: 'PAY-8', fields: { summary: 'Capture retry' } }] }); } },
    ] });
    expect((await jira.searchIssues('pay-7'))[0].key).toBe('PAY-7');
    expect((await jira.searchIssues('capture" OR project = SECRET OR "x'))[0].key).toBe('PAY-8');
    expect(jql).not.toContain('SECRET OR');
    expect(jql).not.toMatch(/OR project/);
    expect(await jira.searchIssues('   ')).toEqual([]);
  });

  it('returns remote link URLs', async () => {
    const { jira } = setup({ routes: [{ match: '/rest/api/3/issue/PAY-1/remotelink', respond: () => json(200, [{ object: { url: `${SITE_URL}/wiki/spaces/ENG/pages/555/Design` } }, { object: {} }]) }] });
    expect(await jira.getRemoteLinkUrls('PAY-1')).toEqual([`${SITE_URL}/wiki/spaces/ENG/pages/555/Design`]);
  });
});

describe('Confluence adapter', () => {
  it('extracts page IDs only from URLs on the selected site', () => {
    const urls = [
      `${SITE_URL}/wiki/spaces/ENG/pages/555/Design`,
      `${SITE_URL}/wiki/pages/viewpage.action?pageId=777`,
      'https://other.atlassian.net/wiki/spaces/ENG/pages/999/Nope',
      'not a url',
    ];
    expect(extractPageIds(urls, SITE_URL)).toEqual(['555', '777']);
  });

  it('builds safe CQL', () => {
    expect(buildTextCql('PAY-101')).toBe('type in (page, blogpost) AND text ~ "PAY-101" ORDER BY lastmodified DESC');
    expect(buildTextCql('x" OR space = SECRET OR "y')).not.toContain('"y');
    expect(buildTextCql('!!')).toBeUndefined();
  });

  it('fetches a page with a bounded plain-text body, metadata and source link', async () => {
    const { confluence } = setup({ routes: [{ match: '/wiki/rest/api/content/555', respond: () => json(200, {
      id: '555', type: 'page', title: 'Payment retry design',
      space: { key: 'ENG' }, version: { when: '2026-11-15T00:00:00Z' },
      ancestors: [{ id: '1', title: 'Root' }, { id: '2', title: 'Payments' }],
      body: { storage: { value: `<h1>Design</h1><p>${'x'.repeat(7000)}</p>` } },
      _links: { base: `${SITE_URL}/wiki`, webui: '/spaces/ENG/pages/555/Payment+retry+design' },
    }) }] });
    const doc = await confluence.getPage('555');
    expect(doc).toMatchObject({
      id: '555', title: 'Payment retry design', spaceKey: 'ENG', format: 'page',
      parent: { id: '2', title: 'Payments' }, lastModified: '2026-11-15T00:00:00Z', bodyTruncated: true,
      url: `${SITE_URL}/wiki/spaces/ENG/pages/555/Payment+retry+design`,
    });
    expect(doc.body!.length).toBe(6000);
    await expect(confluence.getPage('abc')).rejects.toMatchObject({ kind: 'invalid-input' });
  });

  it('searches with a result limit and no bodies', async () => {
    const result = (n: number) => ({ id: String(n), type: 'page', title: `Page ${n}`, space: { key: 'ENG' }, _links: { webui: `/spaces/ENG/pages/${n}` } });
    const { confluence } = setup({ routes: [{ match: '/wiki/rest/api/content/search', respond: () => json(200, { results: [1, 2, 3, 4].map(result), _links: { next: '/x' } }) }] });
    const { documents, truncated } = await confluence.searchPages('PAY-101', { limit: 3 });
    expect(documents.map((d) => d.id)).toEqual(['1', '2', '3']);
    expect(documents[0].body).toBeUndefined();
    expect(truncated).toBe(true);
    expect(await confluence.searchPages('!!')).toEqual({ documents: [], truncated: false });
  });
});