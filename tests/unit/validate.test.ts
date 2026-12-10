import { describe, expect, it } from 'vitest';
import { finalizeAnalysis, validateAnalysisResult } from '../../src/analysis/validate';
import type { AnalysisResult, PrContext } from '../../src/shared/types';

const context = (overrides: Partial<PrContext> = {}): PrContext => ({
  pullRequest: { id: '42', key: 'acme/payments#42', title: 't', state: 'OPEN', createdAt: '', updatedAt: '', author: {}, source: {}, destination: {}, url: 'https://bitbucket.org/acme/payments/pull-requests/42' },
  repository: { id: 'r', fullName: 'acme/payments', name: 'payments', type: 'repo' },
  jiraIssue: undefined,
  jiraIssues: [{ id: '1', key: 'PAY-101', summary: 's', status: 'OPEN', createdAt: '', updatedAt: '', url: 'https://acme.atlassian.net/browse/PAY-101' }],
  confluenceDocuments: [{ id: '555', title: 'Design', format: 'page', url: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/555' }],
  historicalBugs: [{ id: '9', key: 'PAY-9', title: 'b', status: 'CLOSED', url: 'https://acme.atlassian.net/browse/PAY-9' }],
  changedFiles: [{ path: 'src/capture.ts', additions: 1, deletions: 0, status: 'M' }],
  changedFilesTruncated: false,
  diffAvailable: true,
  diffTruncated: false,
  issueKeyCandidates: [],
  limitations: [],
  ...overrides,
});

const result = (overrides: Record<string, unknown> = {}): AnalysisResult =>
  ({
    analysisId: 'a-1', status: 'completed', overallRisk: 'low', summary: 'ok', limitations: [],
    requirements: [{ id: 'req-PAY-101', text: 's', source: 'Jira PAY-101', sourceIds: ['PAY-101'], acceptanceCriteria: [], verified: false }],
    findings: [{
      id: 'f1', category: 'requirement-mismatch', severity: 'medium', confidence: 'low',
      title: 'Retry count', description: 'd', recommendation: 'r', reviewerQuestion: 'q?',
      evidence: [{ type: 'jira', id: 'PAY-101', url: 'https://acme.atlassian.net/browse/PAY-101' }, { type: 'diff', id: 'src/capture.ts' }],
      sourceLinks: ['https://acme.atlassian.net/browse/PAY-101'],
    }],
    ...overrides,
  }) as AnalysisResult;

const issuesFor = (raw: unknown, ctx?: PrContext) => {
  const out = validateAnalysisResult(raw, ctx);
  return out.ok ? [] : out.issues.map((i) => `${i.path}: ${i.message}`);
};

describe('validateAnalysisResult', () => {
  it('accepts a well-formed, evidence-backed result', () => {
    expect(validateAnalysisResult(result(), context())).toMatchObject({ ok: true });
  });

  it('rejects non-objects and schema violations with field paths', () => {
    expect(issuesFor('nope')).toEqual(['$: Analysis output must be an object.']);
    const issues = issuesFor(result({ status: 'great', overallRisk: 'scary', summary: '', limitations: 'x', findings: 'y' }));
    expect(issues.join('\n')).toMatch(/status/);
    expect(issues.join('\n')).toMatch(/overallRisk/);
    expect(issues.join('\n')).toMatch(/summary/);
    expect(issues.join('\n')).toMatch(/limitations/);
    expect(issues.join('\n')).toMatch(/findings/);
  });

  it('rejects findings without evidence', () => {
    const r = result();
    r.findings[0].evidence = [];
    expect(issuesFor(r, context()).join()).toMatch(/at least one evidence/);
  });

  it('rejects links, issues, pages, bugs and files that are not in the retrieved context', () => {
    const r = result();
    r.findings[0].evidence = [
      { type: 'jira', id: 'EVIL-1' },
      { type: 'confluence', id: '999' },
      { type: 'historicalBug', id: 'BUG-0' },
      { type: 'diff', id: 'src/other.ts' },
      { type: 'analysis', url: 'https://evil.example/exfil?d=1' },
    ];
    r.findings[0].sourceLinks = ['https://evil.example/exfil'];
    const text = issuesFor(r, context()).join('\n');
    expect(text).toMatch(/Jira issue that was not retrieved/);
    expect(text).toMatch(/Confluence page that was not retrieved/);
    expect(text).toMatch(/historical bug that was not retrieved/);
    expect(text).toMatch(/not in the changed-file list/);
    expect(text).toMatch(/URL that is not in the retrieved context/);
  });

  it('accepts valid optional requirement statuses and explanations', () => {
    const r = result();
    r.requirements[0].status = 'needs_human_verification';
    r.requirements[0].statusExplanation = 'Related files changed, but the diff does not establish coverage.';
    expect(issuesFor(r, context())).toEqual([]);
  });

  it('rejects invalid optional requirement statuses and empty explanations', () => {
    const badStatus = result();
    badStatus.requirements[0].status = 'definitely-done' as never;
    expect(issuesFor(badStatus, context()).join('\n')).toMatch(/requirements\[0\]\.status/);

    const badExplanation = result();
    badExplanation.requirements[0].statusExplanation = '   ';
    expect(issuesFor(badExplanation, context()).join('\n')).toMatch(/statusExplanation/);
  });

  it('rejects absence claims and diff citations when the diff is unavailable or truncated', () => {
    const r = result();
    r.findings[0].category = 'missing-implementation';
    expect(issuesFor(r, context({ diffAvailable: false })).join('\n')).toMatch(/missing-implementation/);
    expect(issuesFor(r, context({ diffAvailable: false })).join('\n')).toMatch(/no diff was retrieved/);
    expect(issuesFor(r, context({ diffTruncated: true })).join('\n')).toMatch(/missing-implementation/);
    expect(issuesFor(r, context({ changedFilesTruncated: true })).join('\n')).toMatch(/missing-implementation/);
    expect(issuesFor(r, context())).toEqual([]);
  });

  it('bounds finding count and text size', () => {
    const many = result({ findings: Array.from({ length: 51 }, () => result().findings[0]) });
    expect(issuesFor(many).join()).toMatch(/At most 50/);
    expect(issuesFor(result({ summary: 'x'.repeat(5001) })).join()).toMatch(/at most 5000/);
  });
});

describe('finalizeAnalysis', () => {
  it('downgrades completed to incomplete when source material is missing or limited', () => {
    const withCriteria = result();
    withCriteria.requirements[0].acceptanceCriteria = ['Retries three times'];
    expect(finalizeAnalysis(withCriteria, context()).status).toBe('completed');
    expect(finalizeAnalysis(result(), context({ diffAvailable: false })).status).toBe('incomplete');
    expect(finalizeAnalysis(result(), context({ diffTruncated: true })).status).toBe('incomplete');
    expect(finalizeAnalysis(result({ requirements: [] }), context()).status).toBe('incomplete');
    // Requirements without any acceptance criteria are a thin basis for comparison.
    expect(finalizeAnalysis(result(), context()).status).toBe('incomplete');
    expect(finalizeAnalysis(result(), context({ limitations: [{ code: 'timeout', source: 'jira', severity: 'warning', message: 'slow' }] })).status).toBe('incomplete');
  });

  it('surfaces context limitations (without duplicates) and never upgrades a failed result', () => {
    const limitation = { code: 'diff-truncated' as const, source: 'bitbucket' as const, severity: 'warning' as const, message: 'cut' };
    const out = finalizeAnalysis(result({ limitations: ['cut'], status: 'failed' }), context({ limitations: [limitation] }));
    expect(out.limitations.filter((l) => l === 'cut')).toHaveLength(1);
    expect(out.status).toBe('failed');
  });
});