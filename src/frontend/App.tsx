import { useCallback, useEffect, useState } from 'react';
import type {
  AnalysisResult,
  AtlassianConnectionStatus,
  JiraIssueSuggestion,
  PrContext,
  ResolverError,
} from '../shared/types';
import { isValidIssueKey } from '../integrations/jira/normalize';
import {
  fetchAnalysis,
  fetchAtlassianStatus,
  fetchBootstrap,
  fetchContext,
  fetchIssueSuggestions,
  type DataMode,
} from './api';
import { AnalysisPanel, type AnalysisState } from './components/AnalysisPanel';
import { ChangedFilesPanel } from './components/ChangedFilesPanel';
import { ConnectionBanner } from './components/ConnectionBanner';
import { ConfluencePanel } from './components/ConfluencePanel';
import { FindingsPanel } from './components/FindingsPanel';
import { HistoricalBugsPanel } from './components/HistoricalBugsPanel';
import { LimitationsPanel } from './components/LimitationsPanel';
import { LinkedIssuesPanel } from './components/LinkedIssuesPanel';
import { PrHeader } from './components/PrHeader';
import { RequirementsPanel } from './components/RequirementsPanel';

const MAX_MANUAL_KEYS = 5;

const FALLBACK_LOAD_ERROR: ResolverError = {
  code: 'unavailable',
  message: 'The companion could not load this pull request context.',
  retryable: true,
};

type Phase = 'loading' | 'ready' | 'error';

const SECTION_LINKS = [
  { href: '#pr-heading', label: 'PR' },
  { href: '#analysis-heading', label: 'Analysis' },
  { href: '#findings-heading', label: 'Findings' },
  { href: '#issues-heading', label: 'Context' },
  { href: '#files-heading', label: 'Files' },
] as const;

const App = () => {
  const [phase, setPhase] = useState<Phase>('loading');
  const [mode, setMode] = useState<DataMode | null>(null);
  const [context, setContext] = useState<PrContext | null>(null);
  const [connection, setConnection] = useState<AtlassianConnectionStatus | null>(null);
  const [loadError, setLoadError] = useState<ResolverError | null>(null);
  const [manualKeys, setManualKeys] = useState<string[]>([]);
  const [siteId, setSiteId] = useState<string | undefined>(undefined);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [analysisState, setAnalysisState] = useState<AnalysisState>('idle');
  const [analysisError, setAnalysisError] = useState<ResolverError | null>(null);

  const load = useCallback(async (keys: string[], selectedSite?: string) => {
    setPhase('loading');
    setLoadError(null);
    setAnalysis(null);
    setAnalysisState('idle');
    setAnalysisError(null);

    try {
      const bootstrap = await fetchBootstrap();
      setMode(bootstrap.mode);

      const [contextServing, statusServing] = await Promise.all([
        fetchContext({ manualIssueKeys: keys, siteId: selectedSite }),
        fetchAtlassianStatus(selectedSite),
      ]);
      setMode(contextServing.mode);

      if (!contextServing.result.ok) {
        setContext(null);
        setLoadError(contextServing.result.error);
        setPhase('error');
        return;
      }

      setContext(contextServing.result.data);
      setConnection(statusServing.result.ok ? statusServing.result.data : null);
      setPhase('ready');
    } catch {
      setLoadError(FALLBACK_LOAD_ERROR);
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    void load([], undefined);
  }, [load]);

  const reload = useCallback(() => {
    void load(manualKeys, siteId);
  }, [load, manualKeys, siteId]);

  function handleAddManualKey(rawKey: string): boolean {
    const key = rawKey.trim().toUpperCase();
    if (!isValidIssueKey(key)) return false;
    if (manualKeys.includes(key) || manualKeys.length >= MAX_MANUAL_KEYS) return false;
    const next = [...manualKeys, key];
    setManualKeys(next);
    void load(next, siteId);
    return true;
  }

  async function handleSearchIssues(query: string): Promise<JiraIssueSuggestion[]> {
    const serving = await fetchIssueSuggestions(query, siteId);
    if (!serving.result.ok) throw new Error(serving.result.error.message);
    return serving.result.data;
  }

  function handleSelectSite(nextSiteId: string) {
    if (nextSiteId === '') return;
    setSiteId(nextSiteId);
    void load(manualKeys, nextSiteId);
  }

  async function handleRunAnalysis() {
    setAnalysisState('running');
    setAnalysisError(null);

    try {
      const serving = await fetchAnalysis({ manualIssueKeys: manualKeys, siteId });
      setMode(serving.mode);
      if (!serving.result.ok) {
        setAnalysisError(serving.result.error);
        setAnalysisState('error');
        return;
      }
      setContext(serving.result.data.context);
      setAnalysis(serving.result.data.analysis);
      setAnalysisState('ready');
    } catch {
      setAnalysisError({
        code: 'unavailable',
        message: 'The analysis request failed. Retry in a moment.',
        retryable: true,
      });
      setAnalysisState('error');
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <p className="eyebrow">REVIEW CONTEXT</p>
        <h1>PR Context Companion</h1>
        <p className="tagline">Every pull request deserves context.</p>
      </header>

      {mode === 'mock' && (
        <div className="preview-banner" role="note">
          <strong>Preview data.</strong> This card is not running inside Bitbucket, so the panels show
          sample data. Open it from a pull request for real context.
        </div>
      )}

      {phase === 'loading' && (
        <div className="loading-state" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Loading pull request context…</p>
        </div>
      )}

      {phase === 'error' && loadError && (
        <section className="error-state" role="alert">
          <h2>Context unavailable</h2>
          <p>{loadError.message}</p>
          {loadError.retryable && (
            <button type="button" className="button primary" onClick={reload}>
              Retry
            </button>
          )}
        </section>
      )}

      {phase === 'ready' && context && (
        <main className="content">
          <nav className="section-nav" aria-label="Review sections">
            {SECTION_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="section-nav-link">
                {link.label}
              </a>
            ))}
          </nav>
          <ConnectionBanner status={connection} selectedSiteId={siteId} onSelectSite={handleSelectSite} />
          <PrHeader context={context} mode={mode ?? 'mock'} />
          <LimitationsPanel limitations={context.limitations} onRetry={reload} />
          <AnalysisPanel
            analysis={analysis}
            state={analysisState}
            error={analysisError}
            onRun={() => void handleRunAnalysis()}
          />
          <RequirementsPanel requirements={analysis?.requirements ?? []} hasAnalysis={analysis !== null} />
          <FindingsPanel findings={analysis?.findings ?? []} hasAnalysis={analysis !== null} />
          <LinkedIssuesPanel
            context={context}
            manualKeys={manualKeys}
            onAddManualKey={handleAddManualKey}
            onSearchIssues={handleSearchIssues}
          />
          <ConfluencePanel documents={context.confluenceDocuments} />
          <HistoricalBugsPanel bugs={context.historicalBugs} />
          <ChangedFilesPanel context={context} />
          <footer className="read-only-note">
            Read-only companion. It never approves, rejects, merges, comments on, or edits a pull
            request.
          </footer>
        </main>
      )}
    </div>
  );
};

export default App;
