import { describe, expect, it, vi } from 'vitest';
import {
  MIN_ATTEMPT_MS, createProviderFromConfig, describeAiConfig, normalizeBaseUrl, parseModelJson, readAiConfig,
} from '../../src/analysis/providers/http-provider';

const KEY = 'sk-test-super-secret-123';
const reply = (status: number, body: unknown) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const request = { system: 'SYS', user: 'USER', maxTokens: 1500, temperature: 0.1, timeoutMs: 5000 };
const anthropic = { provider: 'anthropic', model: 'm-1', apiKey: KEY };
const openai = { provider: 'openai-compatible', model: 'm-2', apiKey: KEY, baseUrl: 'https://llm.example.com/v1/' };

describe('configuration', () => {
  it('reads Forge variables and treats the placeholder as unset', () => {
    expect(readAiConfig({ AI_PROVIDER: 'Anthropic', AI_MODEL: 'not-configured', AI_API_KEY: ' k ' })).toEqual({
      provider: 'anthropic', model: undefined, apiKey: 'k', baseUrl: undefined,
    });
  });

  it('classifies configuration state and refuses incomplete or unsafe configs', () => {
    expect(describeAiConfig({})).toBe('not-configured');
    expect(describeAiConfig(anthropic)).toBe('configured');
    expect(describeAiConfig({ ...anthropic, apiKey: undefined })).toBe('invalid-config');
    expect(describeAiConfig({ ...anthropic, provider: 'mystery' })).toBe('invalid-config');
    expect(describeAiConfig({ provider: 'openai-compatible', model: 'm', apiKey: KEY })).toBe('invalid-config'); // base URL required
    expect(describeAiConfig({ ...openai, baseUrl: 'http://insecure.example.com' })).toBe('invalid-config');
    expect(createProviderFromConfig({})).toBeNull();
    expect(createProviderFromConfig({ ...anthropic, apiKey: undefined })).toBeNull();
  });

  it('accepts only clean https base URLs', () => {
    expect(normalizeBaseUrl('https://llm.example.com/v1/')).toBe('https://llm.example.com/v1');
    for (const bad of ['http://x.com', 'https://user:pw@x.com', 'https://x.com/?k=1', 'https://x.com/#f', 'not a url', undefined]) {
      expect(normalizeBaseUrl(bad)).toBeUndefined();
    }
  });
});

describe('request shape', () => {
  it('sends an Anthropic Messages request to the default host with the key only in a header', async () => {
    const fetchFn = vi.fn(async () => reply(200, { content: [{ type: 'text', text: '{"a":1}' }] }));
    const provider = createProviderFromConfig(anthropic, { fetchFn })!;
    expect(provider.capabilities()).toEqual({ available: true, name: 'anthropic' });
    expect(await provider.invoke(request)).toEqual({ ok: true, output: { a: 1 } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers['x-api-key']).toBe(KEY);
    expect(init.body).not.toContain(KEY);
    expect(JSON.parse(init.body)).toMatchObject({ model: 'm-1', max_tokens: 1500, temperature: 0.1, system: 'SYS', messages: [{ role: 'user', content: 'USER' }] });
  });

  it('sends a chat-completions request to the configured host only', async () => {
    const fetchFn = vi.fn(async () => reply(200, { choices: [{ message: { content: '```json\n{"b":2}\n```' } }] }));
    const provider = createProviderFromConfig(openai, { fetchFn })!;
    expect(await provider.invoke(request)).toEqual({ ok: true, output: { b: 2 } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe('https://llm.example.com/v1/chat/completions');
    expect(init.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body).messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
  });
});

describe('failure handling', () => {
  const run = (fetchFn: () => Promise<unknown>) =>
    createProviderFromConfig(anthropic, { fetchFn: fetchFn as never })!.invoke(request);

  it('returns generic errors that never contain the key, bodies or prompts', async () => {
    const cases = [
      await run(async () => reply(401, { error: `bad key ${KEY} and prompt USER` })),
      await run(async () => reply(500, 'boom USER')),
      await run(async () => reply(200, { content: [] })),
      await run(async () => reply(200, { content: [{ type: 'text', text: 'not json at all' }] })),
      await run(async () => { throw new Error(`socket closed for key ${KEY}`); }),
    ];
    expect(cases.every((c) => c.ok === false)).toBe(true);
    const text = JSON.stringify(cases);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('USER');
    expect(cases.map((c) => c.error)).toEqual([
      'model API returned HTTP 401', 'model API returned HTTP 500', 'model API response had no text content',
      'model output was not valid JSON', 'model call failed',
    ]);
  });

  it('reports rate limiting distinctly', async () => {
    expect((await run(async () => reply(429, {}))).error).toBe('model API is rate limiting requests');
  });

  it('aborts and reports a timeout when the model is too slow', async () => {
    const fetchFn = vi.fn((_url: string, init: { signal: AbortSignal }) =>
      new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' })))));
    const provider = createProviderFromConfig(anthropic, { fetchFn: fetchFn as never })!;
    vi.useFakeTimers();
    const pending = provider.invoke({ ...request, timeoutMs: 4000 });
    await vi.advanceTimersByTimeAsync(4001);
    expect(await pending).toEqual({ ok: false, error: 'model call timed out' });
    vi.useRealTimers();
  });
});

describe('deadline handling', () => {
  it('does not call the model when too little time remains', async () => {
    const fetchFn = vi.fn();
    const now = () => 10_000;
    const provider = createProviderFromConfig(anthropic, { fetchFn: fetchFn as never, now, deadlineAt: 10_000 + MIN_ATTEMPT_MS })!;
    expect(await provider.invoke(request)).toEqual({ ok: false, error: 'insufficient time budget for a model call' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('caps the attempt at the remaining time', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchFn = (_u: string, init: { signal: AbortSignal }) =>
      new Promise((_, reject) => init.signal.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('x'), { name: 'AbortError' })); }));
    const provider = createProviderFromConfig(anthropic, { fetchFn: fetchFn as never, now: () => Date.now(), deadlineAt: Date.now() + 6000 })!;
    const pending = provider.invoke({ ...request, timeoutMs: 15_000 });
    await vi.advanceTimersByTimeAsync(4600); // 6000 - 1500 margin = 4500
    expect(aborted).toBe(true);
    expect((await pending).ok).toBe(false);
    vi.useRealTimers();
  });
});

describe('parseModelJson', () => {
  it('handles fences and surrounding prose, and rejects non-objects', () => {
    expect(parseModelJson('```json\n{"x":1}\n```')).toEqual({ x: 1 });
    expect(parseModelJson('Here you go: {"x":{"y":2}} thanks')).toEqual({ x: { y: 2 } });
    expect(() => parseModelJson('nothing here')).toThrow();
  });
});