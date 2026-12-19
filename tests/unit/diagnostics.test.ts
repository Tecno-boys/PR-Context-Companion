import { describe, expect, it } from 'vitest';
import { createDiagnostics, newRequestId } from '../../src/diagnostics';

const capture = () => {
  const lines: { level: string; json: Record<string, unknown> }[] = [];
  const sink = {
    info: (l: string) => lines.push({ level: 'info', json: JSON.parse(l) }),
    warn: (l: string) => lines.push({ level: 'warn', json: JSON.parse(l) }),
    error: (l: string) => lines.push({ level: 'error', json: JSON.parse(l) }),
  };
  return { lines, sink };
};

describe('diagnostics', () => {
  it('emits one JSON line per event with a stable request id and elapsed time', () => {
    const { lines, sink } = capture();
    let t = 1000;
    const diag = createDiagnostics('getPrContext', sink, () => t, 'req-fixed');
    t = 1250;
    diag.info('context.summary', { files: 3, diffAvailable: true, limitationCodes: ['no-linked-issue'] });
    expect(lines[0].json).toEqual({
      event: 'context.summary', op: 'getPrContext', requestId: 'req-fixed', t: 250,
      files: 3, diffAvailable: true, limitationCodes: ['no-linked-issue'],
    });
  });

  it('redacts anything that is not a short identifier, so content cannot reach the logs', () => {
    const { lines, sink } = capture();
    const diag = createDiagnostics('x', sink);
    diag.warn('probe', {
      diff: 'export function secret() { return "tok-abc" }',
      url: 'https://acme.atlassian.net/browse/PAY-1?token=abc',
      title: 'PAY-101 Add retry to payment capture',
      list: ['ok-code', 'has spaces and content'],
      nan: Number.NaN,
      'bad key!': 'x',
    });
    const body = JSON.stringify(lines[0].json);
    expect(body).not.toContain('secret');
    expect(body).not.toContain('tok-abc');
    expect(body).not.toContain('atlassian.net');
    expect(lines[0].json.diff).toBe('[redacted]');
    expect(lines[0].json.list).toEqual(['ok-code', '[redacted]']);
    expect(lines[0].json).not.toHaveProperty('nan');
    expect(lines[0].json).not.toHaveProperty('bad key!');
  });

  it('redacts credential-shaped and underscore-joined content even when it looks like an identifier', () => {
    const { lines, sink } = capture();
    createDiagnostics('x', sink).error('probe', {
      bare: 'sk-test-super-secret-123',
      jwt: 'eyJhbGciOiJIUzI1NiJ9abc123def456',
      hex: 'a3f9c2d41b7e8f6050a3f9c2',
      title: 'PAY-101_Add_retry_to_payment_capture',
      word: 'my_api_key_value',
      ok1: 'missing-scope-or-permission',
      ok2: 'atlassian-reauthorization-required',
      ok3: 'bitbucket',
    });
    const j = lines[0].json;
    for (const k of ['bare', 'jwt', 'hex', 'title', 'word']) expect(j[k]).toBe('[redacted]');
    expect([j.ok1, j.ok2, j.ok3]).toEqual(['missing-scope-or-permission', 'atlassian-reauthorization-required', 'bitbucket']);
  });

  it('times stages, logs failures with their class only, and rethrows', async () => {
    const { lines, sink } = capture();
    let t = 0;
    const diag = createDiagnostics('op', sink, () => t, 'req-1');
    await expect(diag.time('ok', async () => { t += 40; return 1; })).resolves.toBe(1);
    const failure = Object.assign(new Error('response body with secret tok-1'), { kind: 'forbidden', source: 'jira' });
    await expect(diag.time('bad', async () => { t += 10; throw failure; })).rejects.toBe(failure);
    expect(lines[0].json).toMatchObject({ event: 'ok.done', ms: 40 });
    expect(lines[1]).toMatchObject({ level: 'error', json: { event: 'bad.failed', ms: 10, kind: 'forbidden', source: 'jira' } });
    expect(JSON.stringify(lines)).not.toContain('tok-1');
  });

  it('generates distinct, well-formed request ids', () => {
    expect(newRequestId()).toMatch(/^req-[0-9a-z]+-[0-9a-z]{4}$/);
    expect(newRequestId(() => 0.1)).not.toBe(newRequestId(() => 0.9));
  });
});