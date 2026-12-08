/**
 * Test doubles for the transport boundary. All data is fabricated; no real
 * customer content is used (see docs/TESTING.md, "Test data and privacy").
 */
import type { AtlassianRequest, AtlassianTransport } from '../../src/integrations/atlassian/transport';
import type { BitbucketRef, BitbucketTransport } from '../../src/integrations/bitbucket/transport';
import { DEFAULT_POLICY, type RawResponse, type RequestPolicy } from '../../src/integrations/http';

export const json = (status: number, body: unknown, extra: Partial<RawResponse> = {}): RawResponse => ({
  status,
  body: JSON.stringify(body),
  contentType: 'application/json',
  ...extra,
});
export const text = (status: number, body: string): RawResponse => ({ status, body, contentType: 'text/plain' });

/** No real sleeping; a generous per-attempt timeout. */
export const fastPolicy = (overrides: Partial<RequestPolicy> = {}): RequestPolicy => ({
  ...DEFAULT_POLICY,
  sleep: async () => undefined,
  ...overrides,
});

export const REF: BitbucketRef = {
  workspaceId: '{11111111-1111-1111-1111-111111111111}',
  repositoryId: '{22222222-2222-2222-2222-222222222222}',
  pullRequestId: '42',
};

export const CLOUD_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
export const SITE_URL = 'https://acme.atlassian.net';

type Handler<A extends unknown[]> = (...args: A) => RawResponse | Promise<RawResponse>;

export interface FakeBitbucketHandlers {
  pullRequest?: Handler<[BitbucketRef]>;
  repository?: Handler<[BitbucketRef]>;
  diffstat?: Handler<[BitbucketRef, number]>;
  diff?: Handler<[BitbucketRef]>;
  commits?: Handler<[BitbucketRef, number]>;
}

export const samplePr = (overrides: Record<string, unknown> = {}) => ({
  id: 42,
  title: 'PAY-101 Add retry to payment capture',
  description: 'Implements the retry policy.',
  state: 'OPEN',
  created_on: '2026-12-01T10:00:00Z',
  updated_on: '2026-12-02T10:00:00Z',
  author: { display_name: 'Alice Example', account_id: 'acct-1' },
  source: { branch: { name: 'feature/PAY-101-retry' } },
  destination: { branch: { name: 'main' }, repository: { full_name: 'acme/payments' } },
  reviewers: [{ display_name: 'Bob Reviewer' }],
  links: { html: { href: 'https://bitbucket.org/acme/payments/pull-requests/42' } },
  ...overrides,
});

export const sampleRepo = () => ({
  uuid: REF.repositoryId,
  full_name: 'acme/payments',
  name: 'payments',
  project: { name: 'Payments' },
});

export const sampleDiff = `diff --git a/src/capture.ts b/src/capture.ts
--- a/src/capture.ts
+++ b/src/capture.ts
@@ -1,3 +1,6 @@
+export function retry() {}
 export function capture() {}
`;

export function fakeBitbucket(handlers: FakeBitbucketHandlers = {}): BitbucketTransport & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async pullRequest(ref) {
      calls.push('pullRequest');
      return (handlers.pullRequest ?? (() => json(200, samplePr())))(ref);
    },
    async repository(ref) {
      calls.push('repository');
      return (handlers.repository ?? (() => json(200, sampleRepo())))(ref);
    },
    async diffstat(ref, page) {
      calls.push(`diffstat:${page}`);
      return (
        handlers.diffstat ??
        (() => json(200, { values: [{ status: 'modified', lines_added: 1, lines_removed: 0, new: { path: 'src/capture.ts' } }] }))
      )(ref, page);
    },
    async diff(ref) {
      calls.push('diff');
      return (handlers.diff ?? (() => text(200, sampleDiff)))(ref);
    },
    async commits(ref, page) {
      calls.push(`commits:${page}`);
      return (handlers.commits ?? (() => json(200, { values: [{ message: 'Implement retry' }] })))(ref, page);
    },
  };
}

export interface AtlassianRoute {
  /** Matches a request path (after /ex/<product>/<cloudId>), e.g. '/rest/api/3/issue/PAY-101'. */
  match: string | RegExp | ((request: AtlassianRequest) => boolean);
  respond: (request: AtlassianRequest) => RawResponse | Promise<RawResponse>;
}

export interface FakeAtlassianOptions {
  connected?: boolean;
  sites?: { id: string; name: string; url: string; scopes?: string[] }[];
  routes?: AtlassianRoute[];
}

export function fakeAtlassian(options: FakeAtlassianOptions = {}): AtlassianTransport & {
  requests: AtlassianRequest[];
  consent: { requested: number };
} {
  const requests: AtlassianRequest[] = [];
  const consent = { requested: 0 };
  let connected = options.connected ?? true;
  const sites = options.sites ?? [{ id: CLOUD_ID, name: 'Acme', url: SITE_URL, scopes: ['read:jira-work'] }];
  return {
    requests,
    consent,
    async hasCredentials() {
      return connected;
    },
    async requestCredentials() {
      consent.requested += 1;
      connected = true;
      return true;
    },
    async getAccount() {
      return connected ? { displayName: 'alice@example.com' } : undefined;
    },
    async send(request) {
      requests.push(request);
      if (request.path === '/oauth/token/accessible-resources') return json(200, sites);
      const stripped = request.path.replace(/^\/ex\/(jira|confluence)\/[^/]+/, '');
      for (const route of options.routes ?? []) {
        const hit =
          typeof route.match === 'string'
            ? stripped === route.match
            : route.match instanceof RegExp
              ? route.match.test(stripped)
              : route.match({ ...request, path: stripped });
        if (hit) return route.respond({ ...request, path: stripped });
      }
      return json(404, { message: 'no route in fake' });
    },
  };
}

export const adf = (...paragraphs: string[]) => ({
  type: 'doc',
  version: 1,
  content: paragraphs.map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })),
});

export const jiraIssueResponse = (key: string, fields: Record<string, unknown> = {}) => ({
  id: '10001',
  key,
  fields: {
    summary: 'Retry failed payment captures',
    description: adf('Payments should be retried.'),
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    priority: { name: 'High' },
    issuetype: { name: 'Story' },
    labels: ['payments'],
    created: '2026-11-01T00:00:00Z',
    updated: '2026-12-01T00:00:00Z',
    project: { key: 'PAY' },
    components: [{ name: 'capture' }],
    issuelinks: [],
    ...fields,
  },
});