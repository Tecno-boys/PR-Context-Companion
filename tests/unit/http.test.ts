import { describe, expect, it, vi } from 'vitest';
import { IntegrationError } from '../../src/integrations/errors';
import { parseRetryAfter, requestWithPolicy } from '../../src/integrations/http';
import { fastPolicy, json } from '../helpers/fakes';

describe('requestWithPolicy', () => {
  it('returns successful responses', async () => {
    const res = await requestWithPolicy('jira', async () => json(200, { ok: true }), fastPolicy());
    expect(res.status).toBe(200);
  });

  it('retries 429 honouring Retry-After, then succeeds', async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi
      .fn()
      .mockResolvedValueOnce(json(429, {}, { retryAfterMs: 1200 }))
      .mockResolvedValueOnce(json(200, {}));
    await requestWithPolicy('jira', send, fastPolicy({ sleep }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1200);
  });

  it('caps back-off and gives up with a rate-limited error after the retry budget', async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => json(429, {}, { retryAfterMs: 60_000 }));
    await expect(requestWithPolicy('confluence', send, fastPolicy({ sleep, maxRetries: 2 }))).rejects.toMatchObject({
      kind: 'rate-limited',
      source: 'confluence',
    });
    expect(send).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [400, 'invalid-input'],
  ])('does not retry %i and classifies it as %s', async (status, kind) => {
    const send = vi.fn(async () => json(status, { secret: 'must-not-leak' }));
    const error = await requestWithPolicy('jira', send, fastPolicy()).catch((e) => e);
    expect(error).toBeInstanceOf(IntegrationError);
    expect(error.kind).toBe(kind);
    expect(error.message).not.toContain('must-not-leak');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('times out slow requests without leaking the underlying error', async () => {
    const send = () => new Promise<never>(() => undefined);
    await expect(requestWithPolicy('jira', send, fastPolicy({ timeoutMs: 20 }))).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('wraps transport exceptions without forwarding their message', async () => {
    const send = async () => {
      throw new Error('connect ECONNRESET https://internal.example/token=abc');
    };
    const error = await requestWithPolicy('bitbucket', send, fastPolicy()).catch((e) => e);
    expect(error.kind).toBe('unavailable');
    expect(error.message).not.toContain('token=abc');
  });

  it('stops before sending when the overall deadline is spent', async () => {
    const send = vi.fn(async () => json(200, {}));
    const policy = fastPolicy({ deadlineAt: Date.now() + 50, now: () => Date.now() + 100 });
    await expect(requestWithPolicy('jira', send, policy)).rejects.toMatchObject({ kind: 'timeout' });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('parseRetryAfter', () => {
  it('parses seconds and dates, ignores junk', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter('not-a-date')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter(new Date(10_000).toUTCString(), () => 4_000)).toBe(6000);
  });
});