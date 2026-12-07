/**
 * Shared request policy: per-attempt timeout, bounded retries for rate limits
 * and transient server errors, an overall deadline, and status classification.
 *
 * Transports return a `RawResponse`; they never throw on HTTP status codes.
 * This keeps Forge-specific code tiny and lets tests drive every failure mode.
 */
import type { LimitationSource } from '../shared/types';
import { IntegrationError, errorForStatus } from './errors';

export interface RawResponse {
  status: number;
  body: string;
  contentType?: string;
  /** Parsed from `Retry-After` (seconds or HTTP date) when present. */
  retryAfterMs?: number;
}

export interface RequestPolicy {
  /** Per-attempt timeout. */
  timeoutMs: number;
  /** Retries after the first attempt, for 429/502/503/504 only. */
  maxRetries: number;
  /** Longest single back-off we will sleep, so retries cannot exhaust the function budget. */
  maxBackoffMs: number;
  /** Absolute time (ms since epoch) by which all work must finish, if any. */
  deadlineAt?: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export const DEFAULT_POLICY: RequestPolicy = {
  timeoutMs: 8_000,
  maxRetries: 2,
  maxBackoffMs: 2_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

/** Forge resolvers time out at 25s; leave headroom for normalization and the response. */
export const FORGE_RESOLVER_BUDGET_MS = 20_000;

export function policyWithBudget(budgetMs: number = FORGE_RESOLVER_BUDGET_MS, base: RequestPolicy = DEFAULT_POLICY): RequestPolicy {
  return { ...base, deadlineAt: base.now() + budgetMs };
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

export function parseRetryAfter(value: string | null | undefined, now: () => number = Date.now): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now());
}

function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number, source: LimitationSource): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new IntegrationError('timeout', source, 'The request timed out.'));
    }, timeoutMs);
  });
  return Promise.race([run(controller.signal), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Send a request under the policy and return the successful response.
 * Throws `IntegrationError` for every non-2xx outcome, timeout or transport failure.
 */
export async function requestWithPolicy(
  source: LimitationSource,
  send: (signal: AbortSignal) => Promise<RawResponse>,
  policy: RequestPolicy,
): Promise<RawResponse> {
  let attempt = 0;
  for (;;) {
    const remaining = policy.deadlineAt === undefined ? Infinity : policy.deadlineAt - policy.now();
    if (remaining < 250) {
      throw new IntegrationError('timeout', source, 'The overall time budget for this request was exhausted.');
    }

    let response: RawResponse;
    try {
      response = await withTimeout(send, Math.min(policy.timeoutMs, remaining), source);
    } catch (error) {
      if (error instanceof IntegrationError) throw error;
      // Do not forward the underlying message: it can contain URLs or identifiers.
      throw new IntegrationError('unavailable', source, 'The request could not be completed.');
    }

    const failure = errorForStatus(source, response.status, response.retryAfterMs);
    if (!failure) return response;

    if (RETRYABLE_STATUS.has(response.status) && attempt < policy.maxRetries) {
      const backoff = Math.min(response.retryAfterMs ?? 500 * 2 ** attempt, policy.maxBackoffMs);
      const left = policy.deadlineAt === undefined ? Infinity : policy.deadlineAt - policy.now();
      if (backoff < left - 250) {
        attempt += 1;
        await policy.sleep(backoff);
        continue;
      }
    }
    throw failure;
  }
}

export function parseJsonBody<T>(source: LimitationSource, response: RawResponse): T {
  try {
    return JSON.parse(response.body) as T;
  } catch {
    throw new IntegrationError('bad-response', source, 'The product API returned a response that was not valid JSON.', {
      status: response.status,
    });
  }
}