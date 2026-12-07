import { describe, expect, it } from 'vitest';
import { discoverIssueKeys } from '../../src/context/issue-keys';

describe('discoverIssueKeys', () => {
  it('finds keys in title, branch, description and commits and records every source', () => {
    const found = discoverIssueKeys({
      title: 'PAY-101 Add retry',
      sourceBranch: 'feature/pay-101-retry',
      description: 'Also relates to PAY-102.',
      commitMessages: ['PAY-101: wip', 'fix PAY-103'],
    });
    const byKey = Object.fromEntries(found.map((f) => [f.key, f.sources]));
    expect(byKey['PAY-101']).toEqual(['pr-title', 'source-branch', 'commit-message']);
    expect(byKey['PAY-102']).toEqual(['pr-description']);
    expect(byKey['PAY-103']).toEqual(['commit-message']);
  });

  it('puts reviewer-supplied keys first and tags them manual', () => {
    const found = discoverIssueKeys({ title: 'PAY-101 x', manualKeys: [' ops-7 '] });
    expect(found[0]).toEqual({ key: 'OPS-7', sources: ['manual'] });
  });

  it('does not treat standards and release labels as issue keys', () => {
    const found = discoverIssueKeys({
      title: 'Handle UTF-8 and SHA-256 per RFC-2616',
      sourceBranch: 'release-2024',
    });
    expect(found).toEqual([]);
  });

  it('does not match keys embedded in longer tokens', () => {
    expect(discoverIssueKeys({ title: 'xPAY-1y and PAY-1a' })).toEqual([]);
  });

  it('returns nothing, not an invented key, when metadata has no key', () => {
    expect(discoverIssueKeys({ title: 'Refactor', description: 'cleanup', sourceBranch: 'main' })).toEqual([]);
  });
});