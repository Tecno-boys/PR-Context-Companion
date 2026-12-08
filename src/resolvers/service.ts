/**
 * Resolver service: the typed boundary between the Custom UI and the
 * integration/context layers.
 *
 * Security and scope rules enforced here:
 * - Workspace, repository and pull-request identity come from the Forge
 *   context supplied by the platform, never from the UI payload.
 * - The UI may send only: manual Jira issue keys, a site choice, and a search
 *   string. All are validated and length-bounded.
 * - Everything is read-only. There is no approve/reject/merge/comment/write path.
 */
import { finalizeAnalysis, validateAnalysisResult } from '../analysis/validate';
import { runAnalysis } from '../analysis';
import { createAtlassianClient, selectSite, type AtlassianClient, type SitePreference } from '../integrations/atlassian/client';
import type { AtlassianTransport } from '../integrations/atlassian/transport';
import type { BitbucketApi } from '../integrations/bitbucket/bitbucket';
import { createConfluenceApi } from '../integrations/confluence/confluence';
import { IntegrationError, toResolverError } from '../integrations/errors';
import { policyWithBudget, type RequestPolicy } from '../integrations/http';
import { createJiraApi } from '../integrations/jira/jira';
import { isValidIssueKey, requirementsFromIssue } from '../integrations/jira/normalize';
import { retrieveContext, type ContextDeps } from '../context/retrieve';
import type {
  AppBootstrap,
  AtlassianConnectionStatus,
  JiraIssueSuggestion,
  PrAnalysisResponse,
  PrContext,
  PrContextInput,
  PullRequestExtensionContext,
  ResolverResult,
} from '../shared/types';

export interface ServiceConfig {
  /** Builds the Bitbucket adapter for a request's time budget. */
  createBitbucket(policy: RequestPolicy): BitbucketApi;
  atlassianTransport: AtlassianTransport;
  /** Non-secret `ATLASSIAN_SITE_URL` configuration. */
  siteUrl?: string;
  /** Override for tests. */
  createPolicy?: () => RequestPolicy;
}

type Json = Record<string, unknown>;
const asRecord = (v: unknown): Json => (v !== null && typeof v === 'object' ? (v as Json) : {});
const asOptionalString = (v: unknown): string | undefined =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;

export const MAX_MANUAL_KEYS = 5;
export const MAX_QUERY_CHARS = 80;

export interface PrRef {
  workspaceId?: string;
  repositoryId?: string;
  pullRequestId?: string;
}

/** Extract PR identity from the Forge resolver context. */
export function extractPrRef(context: unknown): PrRef {
  const ctx = asRecord(context);
  const ext = asRecord(ctx.extension);
  return {
    workspaceId: asOptionalString(ctx.workspaceId) ?? asOptionalString(asRecord(ext.workspace).uuid),
    repositoryId: asOptionalString(asRecord(ext.repository).uuid),
    pullRequestId: asOptionalString(asRecord(ext.pullRequest).id),
  };
}

export function parseManualKeys(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_MANUAL_KEYS) {
    throw new IntegrationError('invalid-input', 'context', `Provide at most ${MAX_MANUAL_KEYS} Jira issue keys.`);
  }
  return value.map((raw) => {
    const key = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!isValidIssueKey(key)) {
      throw new IntegrationError('invalid-input', 'context', 'One of the supplied Jira issue keys is not valid.');
    }
    return key;
  });
}

function parseSiteId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(value)) {
    throw new IntegrationError('invalid-input', 'context', 'The selected Atlassian site is not valid.');
  }
  return value;
}

async function guard<T>(operation: () => Promise<T>): Promise<ResolverResult<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    const resolverError = toResolverError(error);
    // Log only the error class: never bodies, tokens or URLs.
    console.error('resolver failed', { code: resolverError.code, source: (error as { source?: string })?.source });
    return { ok: false, error: resolverError };
  }
}

export function createResolverService(config: ServiceConfig) {
  const newPolicy = config.createPolicy ?? (() => policyWithBudget());

  function atlassianClient(policy: RequestPolicy, siteId?: string): AtlassianClient {
    const preference: SitePreference = { siteId, siteUrl: config.siteUrl };
    return createAtlassianClient(config.atlassianTransport, policy, preference);
  }

  async function buildDeps(policy: RequestPolicy, siteId?: string): Promise<ContextDeps> {
    const bitbucket = config.createBitbucket(policy);
    const client = atlassianClient(policy, siteId);
    try {
      const site = await client.site();
      return {
        bitbucket,
        atlassian: {
          jira: createJiraApi(client),
          confluence: createConfluenceApi(client),
          getSiteUrl: async () => site.url,
        },
      };
    } catch (error) {
      return { bitbucket, atlassianError: error };
    }
  }

  async function loadContext(ctx: unknown, payload: unknown): Promise<PrContext> {
    const body = asRecord(payload);
    const ref = extractPrRef(ctx);
    const input: PrContextInput = {
      ...ref,
      manualIssueKeys: parseManualKeys(body.manualIssueKeys),
      siteId: parseSiteId(body.siteId),
    };
    const deps = await buildDeps(newPolicy(), input.siteId);
    return retrieveContext(input, deps);
  }

  async function connectionStatus(siteId?: string): Promise<AtlassianConnectionStatus> {
    let connected: boolean;
    try {
      connected = await config.atlassianTransport.hasCredentials();
    } catch {
      return { state: 'unavailable' };
    }
    if (!connected) return { state: 'not-connected' };
    const client = atlassianClient(newPolicy(), siteId);
    const account = await config.atlassianTransport.getAccount().catch(() => undefined);
    try {
      const sites = await client.listSites();
      let selectedSiteId: string | undefined;
      try {
        selectedSiteId = selectSite(sites, { siteId, siteUrl: config.siteUrl }).id;
      } catch {
        selectedSiteId = undefined; // ambiguous: the UI must ask the reviewer to choose
      }
      return {
        state: 'connected',
        account: account ? { displayName: account.displayName } : undefined,
        sites: sites.map(({ id, name, url }) => ({ id, name, url })),
        selectedSiteId,
      };
    } catch (error) {
      if (error instanceof IntegrationError && error.kind === 'unauthorized') return { state: 'not-connected' };
      return { state: 'unavailable', account: account ? { displayName: account.displayName } : undefined };
    }
  }

  return {
    /** Returns the raw bootstrap object (not enveloped) for compatibility with the existing card shell. */
    async getBootstrap(ctx: unknown): Promise<AppBootstrap> {
      const ref = extractPrRef(ctx);
      const extension: PullRequestExtensionContext = {
        repositoryUuid: ref.repositoryId,
        pullRequestId: ref.pullRequestId,
      };
      let atlassian: 'connected' | 'not-connected' | 'unavailable' = 'unavailable';
      try {
        atlassian = (await config.atlassianTransport.hasCredentials()) ? 'connected' : 'not-connected';
      } catch {
        atlassian = 'unavailable';
      }
      return {
        product: ref.pullRequestId ? 'bitbucket' : 'unknown',
        extension,
        capabilities: {
          pullRequestRead: Boolean(ref.pullRequestId && ref.repositoryId && ref.workspaceId),
          jiraContext: atlassian,
          confluenceContext: atlassian,
          analysis: 'not-run',
        },
      };
    },

    getAtlassianStatus: (payload: unknown): Promise<ResolverResult<AtlassianConnectionStatus>> =>
      guard(() => connectionStatus(parseSiteId(asRecord(payload).siteId))),

    /** Starts the OAuth consent flow for the signed-in user, then reports status. */
    connectAtlassian: (payload: unknown): Promise<ResolverResult<AtlassianConnectionStatus>> =>
      guard(async () => {
        await config.atlassianTransport.requestCredentials();
        return connectionStatus(parseSiteId(asRecord(payload).siteId));
      }),

    getPrContext: (ctx: unknown, payload: unknown): Promise<ResolverResult<PrContext>> =>
      guard(() => loadContext(ctx, payload)),

    /** Manual Jira selection fallback: find issues by key or summary text. */
    searchJiraIssues: (payload: unknown): Promise<ResolverResult<JiraIssueSuggestion[]>> =>
      guard(async () => {
        const body = asRecord(payload);
        const query = typeof body.query === 'string' ? body.query.trim().slice(0, MAX_QUERY_CHARS) : '';
        if (query === '') throw new IntegrationError('invalid-input', 'context', 'Enter an issue key or part of its summary.');
        const policy = newPolicy();
        const client = atlassianClient(policy, parseSiteId(body.siteId));
        return createJiraApi(client).searchIssues(query, 10);
      }),

    analyzePullRequest: (ctx: unknown, payload: unknown): Promise<ResolverResult<PrAnalysisResponse>> =>
      guard(async () => {
        const context = await loadContext(ctx, payload);
        const requirements = context.jiraIssues.flatMap(requirementsFromIssue);
        // Developer 2 replaces this call with the real analysis pipeline.
        const raw = await runAnalysis(context, requirements, []);
        const validation = validateAnalysisResult(raw, context);
        if (!validation.ok) {
          console.error('analysis output rejected', { issues: validation.issues.length });
          throw new IntegrationError('bad-response', 'context', 'The analysis output failed validation and was discarded.');
        }
        return { context, analysis: finalizeAnalysis(validation.value, context) };
      }),
  };
}

export type ResolverService = ReturnType<typeof createResolverService>;