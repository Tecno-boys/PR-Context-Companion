/**
 * Fallback AI provider.
 *
 * Used when no real model provider is configured. It never calls an external
 * model and never fabricates findings. Analysis degrades gracefully to an
 * `incomplete` result describing why analysis could not run.
 */
import type { AIProvider, ProviderResponse } from './provider';

export class FallbackAIProvider implements AIProvider {
  capabilities() {
    return { available: false, name: 'fallback', maxInputTokens: 0 };
  }

  async invoke(_request?: unknown): Promise<ProviderResponse> {
    return {
      ok: false,
      error: 'No AI provider configured; analysis cannot run.',
    };
  }
}
