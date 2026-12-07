import { describe, expect, it } from 'vitest';
import {
  DIFFSTAT_PAGE_LENGTH,
  MAX_DIFF_CHARS,
  MAX_DIFFSTAT_PAGES,
  createBitbucketApi,
} from '../../src/integrations/bitbucket/bitbucket';
import { REF, fakeBitbucket, fastPolicy, json, sampleDiff, text } from '../helpers/fakes';

const api = (handlers = {}) => createBitbucketApi(fakeBitbucket(handlers), fastPolicy());

describe('Bitbucket adapter', () => {
  it('maps pull request and repository metadata', async () => {
    const a = api();
    const pr = await a.getPullRequest(REF);
    expect(pr).toMatchObject({
      id: '42',
      key: 'acme/payments#42',
      state: 'OPEN',
      title: 'PAY-101 Add retry to payment capture',
      author: { displayName: 'Alice Example', accountId: 'acct-1' },
      source: { branch: { name: 'feature/PAY-101-retry' } },
      destination: { branch: { name: 'main' } },
      reviewers: ['Bob Reviewer'],
      url: 'https://bitbucket.org/acme/payments/pull-requests/42',
    });
    expect(await a.getRepository(REF)).toMatchObject({ fullName: 'acme/payments', name: 'payments', type: 'repo' });
  });

  it('rejects unsafe identifiers before any request is made', async () => {
    const transport = fakeBitbucket();
    const a = createBitbucketApi(transport, fastPolicy());
    await expect(a.getPullRequest({ ...REF, pullRequestId: '42/../../secrets' })).rejects.toMatchObject({ kind: 'invalid-input' });
    await expect(a.getPullRequest({ ...REF, workspaceId: 'a b' })).rejects.toMatchObject({ kind: 'invalid-input' });
    expect(transport.calls).toEqual([]);
  });

  it('follows diffstat pagination and maps statuses', async () => {
    const pages: Record<number, unknown> = {
      1: { values: [{ status: 'added', lines_added: 5, lines_removed: 0, new: { path: 'a.ts' } }], next: 'x' },
      2: {
        values: [
          { status: 'removed', lines_added: 0, lines_removed: 7, old: { path: 'b.ts' } },
          { status: 'renamed', lines_added: 0, lines_removed: 0, old: { path: 'c.ts' }, new: { path: 'd.ts' } },
          { status: 'weird', lines_added: 1, lines_removed: 1, new: { path: 'e.ts' } },
          { status: 'modified' }, // no path: dropped
        ],
      },
    };
    const { files, truncated } = await api({ diffstat: (_r: unknown, page: number) => json(200, pages[page]) }).getChangedFiles(REF);
    expect(truncated).toBe(false);
    expect(files).toEqual([
      { path: 'a.ts', additions: 5, deletions: 0, status: 'A' },
      { path: 'b.ts', additions: 0, deletions: 7, status: 'D' },
      { path: 'd.ts', additions: 0, deletions: 0, status: 'R' },
      { path: 'e.ts', additions: 1, deletions: 1, status: 'M' },
    ]);
  });

  it('marks the file list truncated when pages never end', async () => {
    const transport = fakeBitbucket({ diffstat: () => json(200, { values: [{ status: 'added', new: { path: 'f.ts' } }], next: 'more' }) });
    const { files, truncated } = await createBitbucketApi(transport, fastPolicy()).getChangedFiles(REF);
    expect(truncated).toBe(true);
    expect(files).toHaveLength(MAX_DIFFSTAT_PAGES);
    expect(DIFFSTAT_PAGE_LENGTH).toBe(100);
  });

  it('returns diff text, truncating beyond the size bound', async () => {
    expect(await api().getDiff(REF)).toEqual({ diffAvailable: true, diffText: sampleDiff, truncated: false });
    const huge = `@@ -1 +1 @@\n${'x'.repeat(MAX_DIFF_CHARS + 10)}`;
    const result = await api({ diff: () => text(200, huge) }).getDiff(REF);
    expect(result.truncated).toBe(true);
    expect(result.diffText).toHaveLength(MAX_DIFF_CHARS);
  });

  it('reports empty and binary-only diffs as unavailable with a reason', async () => {
    expect(await api({ diff: () => text(200, '  \n') }).getDiff(REF)).toMatchObject({ diffAvailable: false, reason: 'empty' });
    const binary = 'diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n';
    expect(await api({ diff: () => text(200, binary) }).getDiff(REF)).toMatchObject({ diffAvailable: false, reason: 'binary-only' });
  });

  it('surfaces permission, not-found and bad-JSON failures as typed errors', async () => {
    await expect(api({ pullRequest: () => json(403, {}) }).getPullRequest(REF)).rejects.toMatchObject({ kind: 'forbidden', source: 'bitbucket' });
    await expect(api({ pullRequest: () => json(404, {}) }).getPullRequest(REF)).rejects.toMatchObject({ kind: 'not-found' });
    await expect(api({ pullRequest: () => text(200, '<html>') }).getPullRequest(REF)).rejects.toMatchObject({ kind: 'bad-response' });
  });

  it('collects commit messages for key discovery', async () => {
    expect(await api().getCommitMessages(REF)).toEqual({ messages: ['Implement retry'], truncated: false });
  });
});