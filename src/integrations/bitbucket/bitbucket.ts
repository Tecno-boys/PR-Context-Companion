/**
 * Bitbucket / pull request adapter (read-only).
 *
 * Retrieves PR metadata, repository metadata, changed files (paginated
 * diffstat), a size-bounded diff, and commit messages (used only for
 * deterministic Jira key discovery). Transport details live in
 * `forge-transport.ts`; this module owns validation, pagination, truncation
 * and normalization into the shared contracts.
 */
import type { PullRequest, Repository, PrContext } from '../../shared/types';
import { IntegrationError } from '../errors';
import { DEFAULT_POLICY, parseJsonBody, requestWithPolicy, type RequestPolicy } from '../http';
import type { BitbucketRef, BitbucketTransport } from './transport';

export type ChangedFile = PrContext['changedFiles'][number];

export const MAX_DIFF_CHARS = 200_000;
export const DIFFSTAT_PAGE_LENGTH = 100;
export const MAX_DIFFSTAT_PAGES = 10;
export const MAX_COMMIT_PAGES = 1;
export const COMMIT_PAGE_LENGTH = 50;

export interface DiffResult {
  diffAvailable: boolean;
  diffText?: string;
  truncated: boolean;
  /** Why no usable diff text exists, so the UI can say something specific. */
  reason?: 'empty' | 'binary-only';
}

export interface BitbucketApi {
  getPullRequest(ref: BitbucketRef): Promise<PullRequest>;
  getRepository(ref: BitbucketRef): Promise<Repository>;
  getChangedFiles(ref: BitbucketRef): Promise<{ files: ChangedFile[]; truncated: boolean }>;
  getDiff(ref: BitbucketRef): Promise<DiffResult>;
  getCommitMessages(ref: BitbucketRef): Promise<{ messages: string[]; truncated: boolean }>;
}

const SAFE_ID = /^[\w.{}~-]{1,100}$/;
const PR_ID = /^\d{1,12}$/;

export function validateRef(ref: BitbucketRef): void {
  if (!SAFE_ID.test(ref.workspaceId ?? '') || !SAFE_ID.test(ref.repositoryId ?? '') || !PR_ID.test(ref.pullRequestId ?? '')) {
    throw new IntegrationError('invalid-input', 'bitbucket', 'A valid Bitbucket workspace, repository and pull request ID are required.');
  }
}

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json => (value !== null && typeof value === 'object' ? (value as Json) : {});
const asString = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asNumber = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

const PR_STATES = new Set(['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED']);

export function mapPullRequest(raw: Json, ref: BitbucketRef): PullRequest {
  const author = asObject(raw.author);
  const source = asObject(raw.source);
  const destination = asObject(raw.destination);
  const destRepo = asObject(destination.repository);
  const state = String(raw.state ?? '').toUpperCase();
  const fullName = asString(destRepo.full_name) ?? ref.repositoryId;
  return {
    id: String(raw.id ?? ref.pullRequestId),
    key: `${fullName}#${raw.id ?? ref.pullRequestId}`,
    title: asString(raw.title) ?? '',
    description: asString(raw.description),
    state: (PR_STATES.has(state) ? state : 'OPEN') as PullRequest['state'],
    createdAt: asString(raw.created_on) ?? '',
    updatedAt: asString(raw.updated_on) ?? '',
    author: { displayName: asString(author.display_name), accountId: asString(author.account_id) },
    source: { branch: { name: asString(asObject(source.branch).name) } },
    destination: { branch: { name: asString(asObject(destination.branch).name) } },
    reviewers: asArray(raw.reviewers)
      .map((r) => asString(asObject(r).display_name))
      .filter((name): name is string => name !== undefined),
    url: asString(asObject(asObject(raw.links).html).href),
  };
}

export function mapRepository(raw: Json): Repository {
  const project = asObject(raw.project);
  return {
    id: asString(raw.uuid) ?? '',
    fullName: asString(raw.full_name) ?? '',
    name: asString(raw.name) ?? '',
    project: asString(project.name),
    type: 'repo',
  };
}

const DIFFSTAT_STATUS: Record<string, ChangedFile['status']> = {
  added: 'A',
  removed: 'D',
  modified: 'M',
  renamed: 'R',
};

export function mapDiffstatEntry(raw: unknown): ChangedFile | undefined {
  const entry = asObject(raw);
  const path = asString(asObject(entry.new).path) ?? asString(asObject(entry.old).path);
  if (!path) return undefined;
  return {
    path,
    additions: asNumber(entry.lines_added),
    deletions: asNumber(entry.lines_removed),
    status: DIFFSTAT_STATUS[String(entry.status)] ?? 'M',
  };
}

export function createBitbucketApi(transport: BitbucketTransport, policy: RequestPolicy = DEFAULT_POLICY): BitbucketApi {
  const call = (send: (signal: AbortSignal) => Promise<import('../http').RawResponse>) =>
    requestWithPolicy('bitbucket', send, policy);

  return {
    async getPullRequest(ref) {
      validateRef(ref);
      const response = await call((s) => transport.pullRequest(ref, s));
      return mapPullRequest(parseJsonBody<Json>('bitbucket', response), ref);
    },

    async getRepository(ref) {
      validateRef(ref);
      const response = await call((s) => transport.repository(ref, s));
      return mapRepository(parseJsonBody<Json>('bitbucket', response));
    },

    async getChangedFiles(ref) {
      validateRef(ref);
      const files: ChangedFile[] = [];
      let truncated = false;
      for (let page = 1; page <= MAX_DIFFSTAT_PAGES; page += 1) {
        const response = await call((s) => transport.diffstat(ref, page, DIFFSTAT_PAGE_LENGTH, s));
        const body = parseJsonBody<Json>('bitbucket', response);
        for (const entry of asArray(body.values)) {
          const mapped = mapDiffstatEntry(entry);
          if (mapped) files.push(mapped);
        }
        if (!asString(body.next)) return { files, truncated };
        if (page === MAX_DIFFSTAT_PAGES) truncated = true;
      }
      return { files, truncated };
    },

    async getDiff(ref) {
      validateRef(ref);
      const response = await call((s) => transport.diff(ref, s));
      const text = response.body;
      if (text.trim() === '') return { diffAvailable: false, truncated: false, reason: 'empty' };
      if (!/^@@ /m.test(text) && /^Binary files /m.test(text)) {
        return { diffAvailable: false, truncated: false, reason: 'binary-only' };
      }
      if (text.length > MAX_DIFF_CHARS) {
        return { diffAvailable: true, diffText: text.slice(0, MAX_DIFF_CHARS), truncated: true };
      }
      return { diffAvailable: true, diffText: text, truncated: false };
    },

    async getCommitMessages(ref) {
      validateRef(ref);
      const messages: string[] = [];
      let truncated = false;
      for (let page = 1; page <= MAX_COMMIT_PAGES; page += 1) {
        const response = await call((s) => transport.commits(ref, page, COMMIT_PAGE_LENGTH, s));
        const body = parseJsonBody<Json>('bitbucket', response);
        for (const commit of asArray(body.values)) {
          const message = asString(asObject(commit).message);
          if (message) messages.push(message);
        }
        if (asString(body.next) && page === MAX_COMMIT_PAGES) truncated = true;
        if (!asString(body.next)) break;
      }
      return { messages, truncated };
    },
  };
}