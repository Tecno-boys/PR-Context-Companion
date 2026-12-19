/**
 * Backend diagnostics.
 *
 * One structured JSON line per event, correlated by `requestId`, readable with
 * `forge logs`. The logger only accepts counts, booleans and short code-like
 * strings (identifiers such as limitation codes or stage names). Anything else
 * is replaced with "[redacted]". This is a safety net, not a licence: call sites
 * pass counts and codes only. Strings that look like credentials (secret-ish words,
 * long mixed letter/digit runs, `sk-`/`tok-` prefixes) are redacted even when short.
 */
export type DiagValue = number | boolean | string | string[] | undefined;
export type DiagFields = Record<string, DiagValue>;

export interface DiagSink {
  info(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

export interface Diagnostics {
  readonly requestId: string;
  /** Milliseconds since this diagnostics instance was created. */
  elapsedMs(): number;
  info(event: string, fields?: DiagFields): void;
  warn(event: string, fields?: DiagFields): void;
  error(event: string, fields?: DiagFields): void;
  /** Run `fn`, logging `<stage>.done` (or `<stage>.failed`) with its duration. Never swallows errors. */
  time<T>(stage: string, fn: () => Promise<T>, fields?: () => DiagFields): Promise<T>;
}

const IDENTIFIER = /^[A-Za-z0-9_.:-]{1,64}$/;
/** Whole words only, so `atlassian-reauthorization-required` (a limitation code) is not mistaken for a credential. */
const SECRET_WORDS = /(?<![A-Za-z0-9])(secret|token|password|passwd|bearer|authorization|api[_-]?key|credential)(?![A-Za-z0-9])/i;
/** Long mixed letter+digit runs look like tokens or hashes, not codes. */
const TOKEN_SHAPED = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9_.:-]{20,}$/;

/** Short code-like strings only (stage names, error kinds, limitation codes). Anything that could carry content or a credential is redacted. */
function isSafeString(value: string): boolean {
  return IDENTIFIER.test(value) && !SECRET_WORDS.test(value) && !TOKEN_SHAPED.test(value) && !/^(sk|ghp|xox[a-z]|tok|key)[-_]/i.test(value);
}
const MAX_ARRAY = 20;

function safe(value: DiagValue): DiagValue {
  if (value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return typeof value === 'number' && !Number.isFinite(value) ? undefined : value;
  }
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => (isSafeString(v) ? v : '[redacted]'));
  return isSafeString(value) ? value : '[redacted]';
}

export function newRequestId(random: () => number = Math.random, now: () => number = Date.now): string {
  return `req-${now().toString(36)}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

export function createDiagnostics(
  operation: string,
  sink: DiagSink = console,
  now: () => number = Date.now,
  requestId: string = newRequestId(),
): Diagnostics {
  const startedAt = now();
  const emit = (level: keyof DiagSink, event: string, fields: DiagFields = {}) => {
    const cleaned: Record<string, DiagValue> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(key)) {
        const v = safe(value);
        if (v !== undefined) cleaned[key] = v;
      }
    }
    sink[level](JSON.stringify({ event, op: operation, requestId, t: now() - startedAt, ...cleaned }));
  };

  return {
    requestId,
    elapsedMs: () => now() - startedAt,
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
    async time(stage, fn, fields) {
      const stageStart = now();
      try {
        const result = await fn();
        emit('info', `${stage}.done`, { ms: now() - stageStart, ...(fields?.() ?? {}) });
        return result;
      } catch (error) {
        const e = error as { kind?: unknown; source?: unknown };
        emit('error', `${stage}.failed`, {
          ms: now() - stageStart,
          kind: typeof e?.kind === 'string' ? e.kind : 'unexpected',
          source: typeof e?.source === 'string' ? e.source : undefined,
        });
        throw error;
      }
    },
  };
}