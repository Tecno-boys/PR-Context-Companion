import type {
  AppBootstrap,
  AtlassianConnectionStatus,
  JiraIssueSuggestion,
  PrAnalysisResponse,
  PrContext,
  ResolverError,
  ResolverResult,
} from '../shared/types';
import {
  mockAnalysisResponse,
  mockBootstrap,
  mockConnectionStatus,
  mockIssueSuggestions,
  mockPrContext,
  mockResult,
} from './mockData';

export type DataMode = 'forge' | 'mock';

export interface ContextRequest {
  manualIssueKeys?: string[];
  siteId?: string;
}

export interface BootstrapState {
  bootstrap: AppBootstrap;
  mode: DataMode;
}

export interface ServingResult<T> {
  mode: DataMode;
  result: ResolverResult<T>;
}

let mode: DataMode = 'forge';

type ForgeBridge = typeof import('@forge/bridge');

let bridgePromise: Promise<ForgeBridge | null> | null = null;

function canUsePreviewData(): boolean {
  return (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV === true;
}

function getBridge(): Promise<ForgeBridge | null> {
  if (typeof window === 'undefined' || window.parent === window) {
    return Promise.resolve(null);
  }
  if (!bridgePromise) {
    bridgePromise = import('@forge/bridge').catch(() => null);
  }
  return bridgePromise;
}

function unwrap<T>(value: unknown): T {
  if (value !== null && typeof value === 'object' && 'body' in value) {
    return (value as { body: T }).body;
  }
  return value as T;
}

function isEnvelope(value: unknown): value is ResolverResult<unknown> {
  return value !== null && typeof value === 'object' && 'ok' in value;
}

function isBootstrap(value: unknown): value is AppBootstrap {
  return (
    value !== null &&
    typeof value === 'object' &&
    'capabilities' in value &&
    'extension' in value
  );
}

function bridgeError(message: string): ResolverError {
  return { code: 'unavailable', message, retryable: true };
}

async function invokeResolver<T>(method: string, payload?: Record<string, unknown>): Promise<ResolverResult<T>> {
  const bridge = await getBridge();
  if (!bridge) {
    return { ok: false, error: bridgeError('The companion is not running inside Bitbucket.') };
  }
  try {
    const response = unwrap<unknown>(await bridge.invoke(method, payload));
    if (!isEnvelope(response)) {
      return { ok: false, error: bridgeError('The companion received an unexpected response.') };
    }
    return response as ResolverResult<T>;
  } catch {
    return {
      ok: false,
      error: bridgeError('The companion could not reach the Forge resolver. Retry from the pull request.'),
    };
  }
}

export async function fetchBootstrap(): Promise<BootstrapState> {
  const bridge = await getBridge();
  if (bridge) {
    const response = await bridge.invoke('getBootstrap').catch(() => null);
    const bootstrap = unwrap<unknown>(response);
    if (isBootstrap(bootstrap)) {
      mode = 'forge';
      return { bootstrap, mode };
    }
  }
  if (canUsePreviewData()) {
    mode = 'mock';
    return { bootstrap: mockBootstrap, mode: 'mock' };
  }
  mode = 'mock';
  return {
    bootstrap: {
      product: 'unknown',
      extension: {},
      capabilities: {
        pullRequestRead: false,
        jiraContext: 'unavailable',
        confluenceContext: 'unavailable',
        analysis: 'not-run',
      },
    },
    mode: 'mock',
  };
}

function previewUnavailable(message: string): ResolverError {
  return { code: 'unavailable', message, retryable: false };
}

export async function fetchAtlassianStatus(siteId?: string): Promise<ServingResult<AtlassianConnectionStatus>> {
  if (mode === 'mock') {
    return canUsePreviewData()
      ? { mode, result: mockResult(mockConnectionStatus) }
      : { mode, result: { ok: false, error: previewUnavailable('Open this app from a Bitbucket pull request to check Atlassian connections.') } };
  }
  return { mode, result: await invokeResolver<AtlassianConnectionStatus>('getAtlassianStatus', { siteId }) };
}

export async function fetchContext(request: ContextRequest): Promise<ServingResult<PrContext>> {
  if (mode === 'mock') {
    return canUsePreviewData()
      ? { mode, result: mockResult(mockPrContext) }
      : { mode, result: { ok: false, error: previewUnavailable('Open this app from a Bitbucket pull request to load review context.') } };
  }
  return {
    mode,
    result: await invokeResolver<PrContext>('getPrContext', {
      manualIssueKeys: request.manualIssueKeys ?? [],
      siteId: request.siteId,
    }),
  };
}

export async function fetchAnalysis(request: ContextRequest): Promise<ServingResult<PrAnalysisResponse>> {
  if (mode === 'mock') {
    return canUsePreviewData()
      ? { mode, result: mockResult(mockAnalysisResponse) }
      : { mode, result: { ok: false, error: previewUnavailable('Open this app from a Bitbucket pull request to run analysis.') } };
  }
  return {
    mode,
    result: await invokeResolver<PrAnalysisResponse>('analyzePullRequest', {
      manualIssueKeys: request.manualIssueKeys ?? [],
      siteId: request.siteId,
    }),
  };
}

export async function fetchIssueSuggestions(query: string, siteId?: string): Promise<ServingResult<JiraIssueSuggestion[]>> {
  if (mode === 'mock') {
    return canUsePreviewData()
      ? { mode, result: mockResult(mockIssueSuggestions) }
      : { mode, result: { ok: false, error: previewUnavailable('Open this app from a Bitbucket pull request to search Jira issues.') } };
  }
  return { mode, result: await invokeResolver<JiraIssueSuggestion[]>('searchJiraIssues', { query, siteId }) };
}

export function currentMode(): DataMode {
  return mode;
}
