/**
 * End-to-end backend flow through the real resolver service:
 * Bitbucket + Jira + Confluence (fakes) -> normalized context -> analysis engine
 * -> validation -> structured response. No live services are involved.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AIProvider, AIRequest } from '../../src/analysis/providers/provider';
import { createBitbucketApi } from '../../src/integrations/bitbucket/bitbucket';
import { ANALYSIS_BUDGET_MS, createResolverService } from '../../src/resolvers/service';
import type { AnalysisResult, PrAnalysisResponse, ResolverResult } from '../../src/shared/types';
import {
  REF, SITE_URL, fakeAtlassian, fakeBitbucket, fastPolicy, jiraIssueResponse, json, samplePr, text,
  type AtlassianRoute, type FakeBitbucketHandlers,
} from '../helpers/fakes';

const FORGE_CONTEXT = {
  workspaceId: REF.workspaceId,
  extension: { repository: { uuid: REF.repositoryId }, pullRequest: { id: 42 } },
};

const acDescription = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
    { type: 'bulletList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Capture is retried three times' }] }] },
    ] },
  ],
};

const routes = (overrides: Record<string, AtlassianRoute['respond']> = {}): AtlassianRoute[] => [
  { match: '/rest/api/3/field', respond: overrides.field ?? (() => json(200, [])) },
  { match: /issue\/PAY-101$/, respond: overrides.issue ?? (() => json(200, jiraIssueResponse('PAY-101', { description: acDescription }))) },
  { match: /remotelink$/, respond: () => json(200, []) },
  { match: '/wiki/rest/api/content/search', respond: overrides.search ?? (() => json(200, { results: [] })) },
  { match: '/rest/api/3/search/jql', respond: overrides.jql ?? (() => json(200, { issues: [] })) },
];

function setup(opts: { bitbucket?: FakeBitbucketHandlers; routes?: AtlassianRoute[]; provider?: AIProvider | null; now?: number } = {}) {
  const lines: Record<string, unknown>[] = [];
  const push = (l: string) => lines.push(JSON.parse(l));
  const transport = fakeBitbucket(opts.bitbucket);
  const createProvider = vi.fn((_deadline: number) => opts.provider ?? null);
  const svc = createResolverService({
    createBitbucket: (policy) => createBitbucketApi(transport, policy),
    atlassianTransport: fakeAtlassian({ routes: opts.routes ?? routes() }),
    createPolicy: () => fastPolicy(),
    createProvider,
    now: opts.now === undefined ? undefined : () => opts.now as number,
    diagnosticsSink: { info: push, warn: push, error: push },
  });
  return { svc, lines, createProvider };
}

const ok = (r: ResolverResult<PrAnalysisResponse>) => {
  expect(r.ok).toBe(true);
  return (r as { ok: true; data: PrAnalysisResponse }).data;
};

/** A well-formed model answer with one finding citing real retrieved sources. */
const modelResult = (overrides: Partial<AnalysisResult['findings'][number]> = {}): AnalysisResult => ({
  analysisId: 'model-1', status: 'completed', overallRisk: 'medium', summary: 'Model summary', limitations: [],
  requirements: [],
  findings: [{
    id: 'f-model-1', category: 'requirement-mismatch', severity: 'medium', confidence: 'low',
    title: 'Retry count not visible in diff', description: 'The diff adds a retry helper but no count.',
    recommendation: 'Confirm the retry count.', reviewerQuestion: 'Is the retry limited to three attempts?',
    evidence: [{ type: 'jira', id: 'PAY-101', url: `${SITE_URL}/browse/PAY-101` }],
    sourceLinks: [`${SITE_URL}/browse/PAY-101`],
    ...overrides,
  }],
});

const providerReturning = (output: unknown, seen: AIRequest[] = []): AIProvider => ({
  capabilities: () => ({ available: true, name: 'fake-model' }),
  invoke: async (request) => { seen.push(request); return { ok: true, output }; },
});

describe('context -> engine -> structured response', () => {
  it('returns normalized context plus a validated analysis with no provider configured', async () => {
    const { svc, createProvider } = setup();
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(createProvider).toHaveBeenCalledTimes(1);
    expect(data.context.jiraIssue?.key).toBe('PAY-101');
    expect(data.analysis.requirements.map((r) => r.sourceIds)).toEqual([['PAY-101']]);
    expect(data.analysis.requirements[0].acceptanceCriteria).toEqual(['Capture is retried three times']);
    expect(['completed', 'incomplete']).toContain(data.analysis.status);
    expect(data.analysis.limitations.length).toBeGreaterThan(0); // no Confluence page, no historical bug: said, not hidden
  });

  it('gives the model exactly the retrieved context, labelled, and nothing secret', async () => {
    const seen: AIRequest[] = [];
    const { svc } = setup({ provider: providerReturning(modelResult(), seen) });
    ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(seen).toHaveLength(1);
    const prompt = `${seen[0].system}\n${seen[0].user}`;
    expect(prompt).toContain('PAY-101');                        // retrieved Jira key
    expect(prompt).toContain('Retry failed payment captures');  // retrieved issue summary
    expect(prompt).toContain('Capture is retried three times'); // acceptance criteria
    expect(prompt).toContain('src/capture.ts');                 // changed file
    expect(prompt).not.toMatch(/tok-|api[_-]?key|authorization|Basic /i);
  });

  it('accepts a model finding whose citations exist in the retrieved context', async () => {
    const { svc } = setup({ provider: providerReturning(modelResult()) });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.analysis.findings.map((f) => f.id)).toContain('f-model-1');
  });

  it('drops a model finding that cites sources it was never given (no fabricated references)', async () => {
    const hostile = modelResult({
      evidence: [{ type: 'jira', id: 'EVIL-999', url: 'https://evil.example/exfil' }],
      sourceLinks: ['https://evil.example/exfil'],
    });
    const { svc } = setup({ provider: providerReturning(hostile) });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    const everything = JSON.stringify(data.analysis);
    expect(everything).not.toContain('evil.example');
    expect(everything).not.toContain('EVIL-999');
    expect(data.analysis.findings.find((f) => f.id === 'f-model-1')).toBeUndefined();
  });

  it('falls back to the deterministic engine when the model fails or returns garbage', async () => {
    const failing: AIProvider = { capabilities: () => ({ available: true, name: 'x' }), invoke: async () => ({ ok: false, error: 'model call timed out' }) };
    expect(ok(await setup({ provider: failing }).svc.analyzePullRequest(FORGE_CONTEXT, {})).analysis.analysisId).toBeTruthy();
    const garbage = setup({ provider: providerReturning({ nonsense: true }) });
    expect(ok(await garbage.svc.analyzePullRequest(FORGE_CONTEXT, {})).analysis.requirements).toHaveLength(1);
  });

  it('hands the provider factory a deadline inside the Forge resolver limit', async () => {
    const { svc, createProvider } = setup({ now: 5_000_000 });
    ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    const deadline = createProvider.mock.calls[0][0];
    expect(deadline).toBe(5_000_000 + ANALYSIS_BUDGET_MS);
    expect(ANALYSIS_BUDGET_MS).toBeLessThan(25_000);
  });
});

describe('different pull-request scenarios', () => {
  it('PR with no Jira key: valid incomplete result that explains why', async () => {
    const { svc } = setup({ bitbucket: { pullRequest: () => json(200, samplePr({ title: 'Tidy', description: '', source: { branch: { name: 'cleanup' } } })), commits: () => json(200, { values: [] }) } });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.analysis.status).toBe('incomplete');
    expect(data.context.limitations.map((l) => l.code)).toContain('no-linked-issue');
    expect(data.analysis.requirements).toEqual([]);
    expect(data.analysis.limitations.join(' ')).toMatch(/No requirements/);
  });

  it('merged PR is analysed like any other and keeps its state', async () => {
    const { svc } = setup({ bitbucket: { pullRequest: () => json(200, samplePr({ state: 'MERGED' })) } });
    expect(ok(await svc.analyzePullRequest(FORGE_CONTEXT, {})).context.pullRequest.state).toBe('MERGED');
  });

  it('many issue keys: looks up a bounded number and says the rest were skipped', async () => {
    const title = 'PAY-101 PAY-102 PAY-103 PAY-104 PAY-105 PAY-106 PAY-107 combined';
    const { svc } = setup({ bitbucket: { pullRequest: () => json(200, samplePr({ title })) } });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.context.limitations.map((l) => l.code)).toContain('issue-keys-not-looked-up');
    expect(data.context.issueKeyCandidates).toHaveLength(7);
  });

  it('huge diff: truncated, never claims a missing implementation, status incomplete', async () => {
    const huge = `@@ -1 +1 @@\n${'+x\n'.repeat(120_000)}`;
    const { svc } = setup({ bitbucket: { diff: () => text(200, huge) } });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.context.diffTruncated).toBe(true);
    expect(data.analysis.status).toBe('incomplete');
    expect(data.analysis.findings.some((f) => f.category === 'missing-implementation')).toBe(false);
  });

  it('diff unavailable: still returns an analysis, flagged incomplete', async () => {
    const { svc } = setup({ bitbucket: { diff: () => json(500, {}) } });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.context.diffAvailable).toBe(false);
    expect(data.analysis.status).toBe('incomplete');
  });
});

describe('Jira and Confluence failures', () => {
  it('Jira unavailable: PR context and analysis still return, with an accurate limitation', async () => {
    const down = () => json(500, {});
    const { svc } = setup({ routes: routes({ issue: down, field: down }) });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.context.jiraIssues).toEqual([]);
    expect(data.context.pullRequest.id).toBe('42');
    expect(data.context.limitations.some((l) => l.source === 'jira' && l.retryable)).toBe(true);
    expect(data.analysis.status).toBe('incomplete');
  });

  it('Confluence denied: Jira requirements are still analysed', async () => {
    const { svc } = setup({ routes: routes({ search: () => json(403, {}) }) });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    expect(data.context.limitations.map((l) => l.code)).toContain('missing-scope-or-permission');
    expect(data.analysis.requirements).toHaveLength(1);
  });

  it('Atlassian credentials rejected: one clear configure-app limitation', async () => {
    const { svc } = setup({ routes: routes({ issue: () => json(401, {}) }) });
    const data = ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    const l = data.context.limitations.filter((x) => x.code === 'atlassian-reauthorization-required');
    expect(l).toHaveLength(1);
    expect(l[0].action).toBe('configure-app');
  });
});

describe('error handling and diagnostics', () => {
  it('hard failures carry a request id that matches the backend log', async () => {
    const { svc, lines } = setup({ bitbucket: { pullRequest: () => json(403, { leaked: 'tok-secret' }) } });
    const res = await svc.analyzePullRequest(FORGE_CONTEXT, {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatchObject({ code: 'forbidden', retryable: false });
    expect(res.error.requestId).toMatch(/^req-/);
    const failure = lines.find((l) => l.event === 'resolver.failed');
    expect(failure).toMatchObject({ requestId: res.error.requestId, code: 'forbidden', source: 'bitbucket' });
    expect(JSON.stringify(res)).not.toContain('tok-secret');
  });

  it('logs stage timings and counts but never PR, Jira or diff content', async () => {
    const { svc, lines } = setup({ provider: providerReturning(modelResult()) });
    ok(await svc.analyzePullRequest(FORGE_CONTEXT, {}));
    const events = lines.map((l) => l.event);
    expect(events).toEqual(expect.arrayContaining(['retrieve.done', 'context.summary', 'analysis.start', 'analysis.done', 'analysis.result', 'resolver.ok']));
    expect(new Set(lines.map((l) => l.requestId)).size).toBe(1);
    expect(lines.find((l) => l.event === 'analysis.start')).toMatchObject({ engine: 'model-assisted' });
    const log = JSON.stringify(lines);
    for (const content of ['Retry failed payment captures', 'Add retry to payment capture', 'export function retry', 'Capture is retried', SITE_URL]) {
      expect(log).not.toContain(content);
    }
  });

  it('invalid input is rejected before any network call and still gets a request id', async () => {
    const { svc } = setup();
    const res = await svc.analyzePullRequest(FORGE_CONTEXT, { manualIssueKeys: ['not a key'] });
    expect(res).toMatchObject({ ok: false, error: { code: 'invalid-input', retryable: false } });
    expect((res as { error: { requestId?: string } }).error.requestId).toMatch(/^req-/);
  });

  it('bootstrap reports whether a model is configured', async () => {
    const base = { createBitbucket: () => createBitbucketApi(fakeBitbucket(), fastPolicy()), atlassianTransport: fakeAtlassian() };
    expect((await createResolverService(base).getBootstrap(FORGE_CONTEXT)).capabilities.analysis).toBe('heuristic');
    expect((await createResolverService({ ...base, aiState: 'configured' }).getBootstrap(FORGE_CONTEXT)).capabilities.analysis).toBe('model-assisted');
    expect((await createResolverService({ ...base, aiState: 'invalid-config' }).getBootstrap(FORGE_CONTEXT)).capabilities.analysis).toBe('heuristic');
  });
});