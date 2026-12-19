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
import type { AIProvider } from '../analysis/providers/provider';
import type { AiConfigState } from '../analysis/providers/http-provider';
import { createDiagnostics, type DiagSink, type Diagnostics } from '../diagnostics';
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
  /**
   * Builds the server-side model provider for a request that must finish by
   * `deadlineAt`. Returning null (or omitting this) uses the deterministic engine only.
   */
  createProvider?: (deadlineAt: number) => AIProvider | null;
  /** Whether a model is configured; reported through `getBootstrap`. */
  aiState?: AiConfigState;
  /** Log destination (tests inject one; defaults to `console`). */
  diagnosticsSink?: DiagSink;
  now?: () => number;
}

/**
 * Time budgets. Forge resolvers are cut off at 25 seconds, so analysis shares
 * one deadline: retrieval gets the first part and the model gets what remains.
 * When too little time is left the model is skipped and the deterministic
 * engine answers, so the reviewer always gets a result instead of a timeout.
 */
export const ANALYSIS_BUDGET_MS = 23_000;
export const ANALYSIS_RETRIEVAL_BUDGET_MS = 12_000;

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

async function guard<T>(diag: Diagnostics, operation: () => Promise<T>): Promise<ResolverResult<T>> {
  try {
    const data = await operation();
    diag.info('resolver.ok');
    return { ok: true, data };
  } catch (error) {
    const resolverError = { ...toResolverError(error), requestId: diag.requestId };
    // Only the error class is logged: never response bodies, tokens or URLs.
    diag.error('resolver.failed', {
      code: resolverError.code,
      source: (error as { source?: string })?.source,
      retryable: resolverError.retryable,
    });
    return { ok: false, error: resolverError };
  }
}

/** Counts and codes only: safe to log. */
export function contextSummary(context: PrContext | undefined): Record<string, number | boolean | string[]> {
  if (!context) return {};
  return {
    files: context.changedFiles.length,
    filesTruncated: context.changedFilesTruncated,
    diffAvailable: context.diffAvailable,
    diffTruncated: context.diffTruncated,
    keys: context.issueKeyCandidates.length,
    issues: context.jiraIssues.length,
    docs: context.confluenceDocuments.length,
    bugs: context.historicalBugs.length,
    limitations: context.limitations.length,
    limitationCodes: [...new Set(context.limitations.map((l) => l.code))],
  };
}

export function createResolverService(config: ServiceConfig) {
  const newPolicy = (budgetMs?: number) => (config.createPolicy ? config.createPolicy() : policyWithBudget(budgetMs));
  const now = config.now ?? Date.now;
  const sink = config.diagnosticsSink ?? console;
  const diagnosticsFor = (operation: string) => createDiagnostics(operation, sink, now);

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

  async function loadContext(ctx: unknown, payload: unknown, budgetMs?: number): Promise<PrContext> {
    const body = asRecord(payload);
    const ref = extractPrRef(ctx);
    const input: PrContextInput = {
      ...ref,
      manualIssueKeys: parseManualKeys(body.manualIssueKeys),
      siteId: parseSiteId(body.siteId),
    };
    const deps = await buildDeps(newPolicy(budgetMs), input.siteId);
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
      let atlassian: 'connected' | 'not-connected' | 'unavailable';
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
          analysis: config.aiState === 'configured' ? 'model-assisted' : 'heuristic',
        },
      };
    },

    getAtlassianStatus: (payload: unknown): Promise<ResolverResult<AtlassianConnectionStatus>> =>
      guard(diagnosticsFor('getAtlassianStatus'), () => connectionStatus(parseSiteId(asRecord(payload).siteId))),

    getPrContext: (ctx: unknown, payload: unknown): Promise<ResolverResult<PrContext>> => {
      const diag = diagnosticsFor('getPrContext');
      return guard(diag, async () => {
        const context = await diag.time('retrieve', () => loadContext(ctx, payload));
        diag.info('context.summary', contextSummary(context));
        return context;
      });
    },

    /** Manual Jira selection fallback: find issues by key or summary text. */
    searchJiraIssues: (payload: unknown): Promise<ResolverResult<JiraIssueSuggestion[]>> =>
      guard(diagnosticsFor('searchJiraIssues'), async () => {
        const body = asRecord(payload);
        const query = typeof body.query === 'string' ? body.query.trim().slice(0, MAX_QUERY_CHARS) : '';
        if (query === '') throw new IntegrationError('invalid-input', 'context', 'Enter an issue key or part of its summary.');
        const policy = newPolicy();
        const client = atlassianClient(policy, parseSiteId(body.siteId));
        return createJiraApi(client).searchIssues(query, 10);
      }),

    analyzePullRequest: (ctx: unknown, payload: unknown): Promise<ResolverResult<PrAnalysisResponse>> => {
      const diag = diagnosticsFor('analyzePullRequest');
      return guard(diag, async () => {
        const deadlineAt = now() + ANALYSIS_BUDGET_MS;

        const context = await diag.time('retrieve', () => loadContext(ctx, payload, ANALYSIS_RETRIEVAL_BUDGET_MS));
        diag.info('context.summary', contextSummary(context));

        const requirements = context.jiraIssues.flatMap(requirementsFromIssue);
        const provider = config.createProvider?.(deadlineAt) ?? null;
        diag.info('analysis.start', {
          requirements: requirements.length,
          engine: provider ? 'model-assisted' : 'heuristic',
          msLeft: deadlineAt - now(),
        });

        // Developer 2 pipeline: derives changes from PrContext, assesses coverage, classifies
        // risks (model when a provider is supplied, deterministic rules otherwise), sanitizes
        // findings, and returns a candidate for the canonical re-validation below.
        const raw = await diag.time('analysis', () => runAnalysis(context, requirements, [], { provider }));

        const validation = validateAnalysisResult(raw, context);
        if (!validation.ok) {
          diag.error('analysis.rejected', { issues: validation.issues.length });
          throw new IntegrationError('bad-response', 'context', 'The analysis output failed validation and was discarded.');
        }
        const analysis = finalizeAnalysis(validation.value, context);
        diag.info('analysis.result', {
          status: analysis.status,
          risk: analysis.overallRisk,
          findings: analysis.findings.length,
          requirements: analysis.requirements.length,
          limitations: analysis.limitations.length,
        });
        return { context, analysis };
      });
    },
  };
}

export type ResolverService = ReturnType<typeof createResolverService>;