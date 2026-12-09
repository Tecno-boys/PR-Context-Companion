/**
 * Typed integration failures.
 *
 * Adapters throw `IntegrationError`; the context layer converts them into
 * `ContextLimitation`s (partial results) or `ResolverError`s (hard failures).
 * Messages are written for end users: they never include tokens, response
 * bodies, request URLs with identifiers beyond what the user already sees, or
 * stack traces.
 */
import type { ContextLimitation, LimitationCode, LimitationSource, ResolverError } from '../shared/types';

export type IntegrationErrorKind =
  | 'invalid-input'
  | 'not-connected'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'rate-limited'
  | 'timeout'
  | 'unavailable'
  | 'bad-response'
  | 'ambiguous-site';

export class IntegrationError extends Error {
  readonly kind: IntegrationErrorKind;
  readonly source: LimitationSource;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    kind: IntegrationErrorKind,
    source: LimitationSource,
    message: string,
    options: { status?: number; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'IntegrationError';
    this.kind = kind;
    this.source = source;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }

  get retryable(): boolean {
    return this.kind === 'rate-limited' || this.kind === 'timeout' || this.kind === 'unavailable';
  }
}

export function isIntegrationError(value: unknown): value is IntegrationError {
  return value instanceof IntegrationError;
}

/** Map an HTTP status from a product API to a typed error, or undefined when the status is a success. */
export function errorForStatus(
  source: LimitationSource,
  status: number,
  retryAfterMs?: number,
): IntegrationError | undefined {
  if (status >= 200 && status < 300) return undefined;
  switch (status) {
    case 400:
      return new IntegrationError('invalid-input', source, 'The request was rejected as invalid.', { status });
    case 401:
      return new IntegrationError('unauthorized', source, 'Authorization expired or was revoked.', { status });
    case 403:
      return new IntegrationError('forbidden', source, 'The app or user lacks permission for this content.', { status });
    case 404:
      return new IntegrationError('not-found', source, 'The content was not found or is not visible to this user.', { status });
    case 429:
      return new IntegrationError('rate-limited', source, 'The product API is rate limiting requests.', { status, retryAfterMs });
    default:
      if (status >= 500) {
        return new IntegrationError('unavailable', source, 'The product API is temporarily unavailable.', { status, retryAfterMs });
      }
      return new IntegrationError('bad-response', source, `Unexpected response from the product API (${status}).`, { status });
  }
}

const SOURCE_LABEL: Record<LimitationSource, string> = {
  bitbucket: 'Bitbucket',
  jira: 'Jira',
  confluence: 'Confluence',
  atlassian: 'Atlassian',
  context: 'Context',
};

/** Describe the failed operation to the user, e.g. `fetch the diff`. */
export function toLimitation(error: unknown, what: string, source: LimitationSource): ContextLimitation {
  const label = SOURCE_LABEL[source];
  if (!isIntegrationError(error)) {
    return {
      code: 'source-unavailable',
      source,
      severity: 'warning',
      message: `Could not ${what} from ${label} because of an unexpected error. Treat this source as unchecked.`,
      action: 'retry',
      retryable: true,
    };
  }
  const base = { source: error.source === 'atlassian' ? source : error.source, severity: 'warning' as const };
  const code = (c: LimitationCode) => c;
  switch (error.kind) {
    case 'not-connected':
      return {
        ...base,
        code: code('atlassian-not-connected'),
        message: `Jira and Confluence access is not configured for this app, so ${what} was skipped. An administrator must set the Atlassian credentials.`,
        action: 'configure-app',
      };
    case 'unauthorized':
      return {
        ...base,
        code: code('atlassian-reauthorization-required'),
        message: `The app's ${label} credentials were rejected or have expired, so ${what} was skipped. An administrator must replace the API token.`,
        action: 'configure-app',
      };
    case 'ambiguous-site':
      return {
        ...base,
        code: code('atlassian-site-ambiguous'),
        message: 'More than one Atlassian site is accessible. Choose which site to read Jira and Confluence from.',
        action: 'select-site',
      };
    case 'forbidden':
      return {
        ...base,
        code: code('missing-scope-or-permission'),
        message: `${label} denied access, so ${what} was skipped. The app may lack a scope or you may lack permission.`,
        action: 'check-permissions',
      };
    case 'not-found':
      return {
        ...base,
        severity: 'info',
        code: code('source-unavailable'),
        message: `${label} could not find the content needed to ${what}, or it is not visible to you.`,
      };
    case 'rate-limited':
      return {
        ...base,
        code: code('rate-limited'),
        message: `${label} is rate limiting requests, so ${what} is incomplete. Try again shortly.`,
        action: 'retry',
        retryable: true,
      };
    case 'timeout':
      return {
        ...base,
        code: code('timeout'),
        message: `${label} did not respond in time, so ${what} is incomplete. Try again.`,
        action: 'retry',
        retryable: true,
      };
    default:
      return {
        ...base,
        code: code('source-unavailable'),
        message: `${label} was unavailable, so ${what} is incomplete.`,
        action: 'retry',
        retryable: error.retryable,
      };
  }
}

export function toResolverError(error: unknown): ResolverError {
  if (isIntegrationError(error)) {
    const messages: Partial<Record<IntegrationErrorKind, string>> = {
      'not-connected': 'Jira and Confluence access is not configured for this app.',
      unauthorized: 'The app\'s Atlassian credentials were rejected or have expired.',
      forbidden: 'Access was denied. Check the app permissions and your access to this pull request.',
      'not-found': 'The requested content was not found or is not visible to you.',
      'rate-limited': 'The product API is rate limiting requests. Try again shortly.',
      timeout: 'The request timed out. Try again.',
      unavailable: 'A product API is temporarily unavailable. Try again.',
      'ambiguous-site': 'More than one Atlassian site is accessible. Choose a site first.',
      'invalid-input': error.message,
      'bad-response': 'A product API returned an unexpected response.',
    };
    return { code: error.kind, message: messages[error.kind] ?? 'The request failed.', retryable: error.retryable };
  }
  return { code: 'unavailable', message: 'An unexpected error occurred. Try again.', retryable: true };
}