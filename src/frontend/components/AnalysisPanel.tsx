import type { AnalysisResult, ResolverError } from '../../shared/types';
import { SeverityBadge, Badge } from './Badge';
import { Panel } from './Panel';

export type AnalysisState = 'idle' | 'running' | 'ready' | 'error';

const STATUS_TONE = {
  completed: 'success',
  incomplete: 'warning',
  failed: 'critical',
} as const;

export interface AnalysisPanelProps {
  analysis: AnalysisResult | null;
  state: AnalysisState;
  error: ResolverError | null;
  onRun: () => void;
}

export function AnalysisPanel({ analysis, state, error, onRun }: AnalysisPanelProps) {
  const running = state === 'running';
  const statusLabel = analysis ? analysis.status : 'Not run';

  return (
    <Panel
      id="analysis-heading"
      title="Analysis"
      meta={statusLabel}
      intro="Compares the retrieved requirements with the changed code. It raises review prompts and never makes the review decision."
    >
      {error && (
        <div className="notice notice-error" role="alert">
          {error.message}
        </div>
      )}

      {analysis && (
        <div className="analysis-body">
          <div className="analysis-meta">
            <Badge tone={STATUS_TONE[analysis.status]}>{analysis.status}</Badge>
            <SeverityBadge severity={analysis.overallRisk} prefix="Overall risk" />
          </div>
          <p className="analysis-summary-text">{analysis.summary}</p>
          {analysis.status === 'incomplete' && (
            <p className="analysis-caveat">
              Some source material was missing or partial. Treat every finding as provisional.
            </p>
          )}
          {analysis.limitations.length > 0 && (
            <div className="analysis-limitations">
              <h3>Analysis limitations</h3>
              <ul>
                {analysis.limitations.map((limitation, index) => (
                  <li key={index}>{limitation}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {running && (
        <p className="analysis-status" role="status">
          Analyzing retrieved context…
        </p>
      )}

      <button type="button" className="button primary" onClick={onRun} disabled={running}>
        {running ? 'Analyzing…' : analysis ? 'Re-run analysis' : 'Run analysis'}
      </button>
    </Panel>
  );
}
