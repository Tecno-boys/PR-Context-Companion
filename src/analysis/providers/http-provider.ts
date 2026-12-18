/**
 * Server-side model provider (HTTP).
 *
 * Implements `AIProvider` for two wire formats so the vendor is a
 * configuration choice, not a code change:
 *   - `anthropic`: Anthropic Messages API
 *   - `openai` / `openai-compatible`: Chat Completions style API
 *
 * Safety properties:
 * - Off unless fully configured (`AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`).
 * - The key is read from encrypted Forge variables, sent only to the
 *   configured https host, and never logged or placed in errors.
 * - Every call is bounded by the request deadline. When too little time is
 *   left it fails fast, so the pipeline falls back to the deterministic
 *   engine instead of exceeding the Forge resolver time limit.
 * - Failures are generic: no response bodies, prompts or headers are surfaced.
 *
 * Data egress: enabling this sends PR, Jira and Confluence excerpts to the
 * configured vendor. The team must approve that vendor's retention/region
 * terms, and the host must be listed in `manifest.yml` egress.
 */
import { fetch as forgeFetch } from '@forge/api';
import type { AIProvider, AIRequest, ProviderResponse } from './provider';

export interface AiConfig {
  provider?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
}

export type AiConfigState = 'not-configured' | 'invalid-config' | 'configured';

type FetchLike = (url: string, init: Record<string, unknown>) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface HttpProviderOptions {
  /** Absolute time (ms since epoch) by which the whole request must finish. */
  deadlineAt?: number;
  fetchFn?: FetchLike;
  now?: () => number;
}

/** Time kept back for validation and the response after the model call. */
export const RESPONSE_MARGIN_MS = 1_500;
/** A model call with less than this much time left is not attempted. */
export const MIN_ATTEMPT_MS = 3_000;
const DEFAULT_ATTEMPT_MS = 15_000;

const KINDS = ['anthropic', 'openai', 'openai-compatible'] as const;
type Kind = (typeof KINDS)[number];

const DEFAULT_BASE: Record<Kind, string | undefined> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  'openai-compatible': undefined,
};

export function readAiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  const clean = (v: string | undefined) => (v && v !== 'not-configured' ? v.trim() : undefined);
  return {
    provider: clean(env.AI_PROVIDER)?.toLowerCase(),
    model: clean(env.AI_MODEL),
    apiKey: clean(env.AI_API_KEY),
    baseUrl: clean(env.AI_BASE_URL),
  };
}

/** Validate an https base URL with no credentials, query or fragment. Returns it without a trailing slash. */
export function normalizeBaseUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return undefined;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

function resolve(config: AiConfig): { kind: Kind; baseUrl: string } | undefined {
  const kind = KINDS.find((k) => k === config.provider);
  if (!kind || !config.model || !config.apiKey) return undefined;
  const baseUrl = normalizeBaseUrl(config.baseUrl ?? DEFAULT_BASE[kind]);
  return baseUrl ? { kind, baseUrl } : undefined;
}

export function describeAiConfig(config: AiConfig): AiConfigState {
  const anySet = Boolean(config.provider || config.model || config.apiKey || config.baseUrl);
  if (!anySet) return 'not-configured';
  return resolve(config) ? 'configured' : 'invalid-config';
}

/** Extract a JSON object from model text, tolerating markdown fences and surrounding prose. */
export function parseModelJson(text: string): unknown {
  const unfenced = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('no JSON object');
    return JSON.parse(unfenced.slice(start, end + 1));
  }
}

function modelText(kind: Kind, body: unknown): string | undefined {
  const b = (body ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (kind === 'anthropic') {
    const block = Array.isArray(b.content) ? b.content.find((c: { type?: string }) => c?.type === 'text') : undefined;
    return typeof block?.text === 'string' ? block.text : undefined;
  }
  const content = b.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : undefined;
}

/** Returns a provider, or null when the configuration is absent or invalid. */
export function createProviderFromConfig(config: AiConfig, options: HttpProviderOptions = {}): AIProvider | null {
  const resolved = resolve(config);
  if (!resolved) return null;
  const { kind, baseUrl } = resolved;
  const now = options.now ?? Date.now;
  const fetchFn = options.fetchFn ?? (forgeFetch as unknown as FetchLike);

  return {
    capabilities: () => ({ available: true, name: kind }),

    async invoke(request: AIRequest): Promise<ProviderResponse> {
      const remaining = options.deadlineAt === undefined ? Infinity : options.deadlineAt - now();
      const attemptMs = Math.min(request.timeoutMs ?? DEFAULT_ATTEMPT_MS, remaining - RESPONSE_MARGIN_MS);
      if (attemptMs < MIN_ATTEMPT_MS) return { ok: false, error: 'insufficient time budget for a model call' };

      const messages = { system: request.system, user: request.user };
      const maxTokens = request.maxTokens ?? 2000;
      const temperature = request.temperature ?? 0.2;
      const url = kind === 'anthropic' ? `${baseUrl}/v1/messages` : `${baseUrl}/chat/completions`;
      const headers: Record<string, string> =
        kind === 'anthropic'
          ? { 'x-api-key': config.apiKey as string, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }
          : { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' };
      const body =
        kind === 'anthropic'
          ? { model: config.model, max_tokens: maxTokens, temperature, system: messages.system, messages: [{ role: 'user', content: messages.user }] }
          : {
              model: config.model,
              max_tokens: maxTokens,
              temperature,
              response_format: { type: 'json_object' },
              messages: [{ role: 'system', content: messages.system }, { role: 'user', content: messages.user }],
            };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), attemptMs);
      try {
        const response = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
        if (response.status === 429) return { ok: false, error: 'model API is rate limiting requests' };
        if (response.status < 200 || response.status >= 300) return { ok: false, error: `model API returned HTTP ${response.status}` };
        const text = modelText(kind, JSON.parse(await response.text()));
        if (text === undefined) return { ok: false, error: 'model API response had no text content' };
        try {
          return { ok: true, output: parseModelJson(text) };
        } catch {
          return { ok: false, error: 'model output was not valid JSON' };
        }
      } catch (error) {
        const aborted = (error as { name?: string })?.name === 'AbortError' || controller.signal.aborted;
        return { ok: false, error: aborted ? 'model call timed out' : 'model call failed' };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}