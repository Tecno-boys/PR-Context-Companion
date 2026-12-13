import { useMemo, useState } from 'react';
import type { RiskFinding, Severity } from '../../shared/types';
import { ConfidenceBadge, SeverityBadge } from './Badge';
import { shorten } from './format';
import { EmptyState, Panel } from './Panel';

const CATEGORY_LABEL: Record<RiskFinding['category'], string> = {
  'requirement-mismatch': 'Requirement mismatch',
  'regression-risk': 'Regression risk',
  'missing-implementation': 'Missing implementation',
  performance: 'Performance',
  security: 'Security',
  documentation: 'Documentation',
};

const SEVERITY_OPTIONS: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export interface FindingsPanelProps {
  findings: RiskFinding[];
  hasAnalysis: boolean;
}

export function FindingsPanel({ findings, hasAnalysis }: FindingsPanelProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | Severity>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | RiskFinding['category']>('all');

  const categories = useMemo(
    () => Array.from(new Set(findings.map((finding) => finding.category))),
    [findings],
  );

  const filtered = useMemo(
    () =>
      findings.filter((finding) => {
        if (severityFilter !== 'all' && finding.severity !== severityFilter) return false;
        if (categoryFilter !== 'all' && finding.category !== categoryFilter) return false;
        return true;
      }),
    [categoryFilter, findings, severityFilter],
  );

  const hasFilters = severityFilter !== 'all' || categoryFilter !== 'all';

  return (
    <Panel id="findings-heading" title="Findings" meta={hasAnalysis ? String(findings.length) : undefined}>
      {!hasAnalysis ? (
        <EmptyState>Run analysis to generate evidence-backed review findings.</EmptyState>
      ) : findings.length === 0 ? (
        <EmptyState>No findings were raised from the retrieved context.</EmptyState>
      ) : (
        <>
          <div className="filters" aria-label="Finding filters">
            <label className="filter-field">
              <span>Severity</span>
              <select
                aria-label="Severity filter"
                value={severityFilter}
                onChange={(event) => setSeverityFilter(event.target.value as 'all' | Severity)}
              >
                <option value="all">All severities</option>
                {SEVERITY_OPTIONS.map((severity) => (
                  <option key={severity} value={severity}>
                    {severity}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              <span>Category</span>
              <select
                aria-label="Category filter"
                value={categoryFilter}
                onChange={(event) =>
                  setCategoryFilter(event.target.value as 'all' | RiskFinding['category'])
                }
              >
                <option value="all">All categories</option>
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABEL[category]}
                  </option>
                ))}
              </select>
            </label>
            {hasFilters && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  setSeverityFilter('all');
                  setCategoryFilter('all');
                }}
              >
                Clear filters
              </button>
            )}
            <p className="filter-summary" aria-live="polite">
              Showing {filtered.length} of {findings.length}
            </p>
          </div>

          {filtered.length === 0 ? (
            <EmptyState>No findings match the selected filters.</EmptyState>
          ) : (
            <ul className="finding-list">
              {filtered.map((finding) => (
                <li key={finding.id} className={`finding finding-${finding.severity}`}>
                  <div className="finding-head">
                    <SeverityBadge severity={finding.severity} />
                    <ConfidenceBadge confidence={finding.confidence} />
                    <span className="finding-category">{CATEGORY_LABEL[finding.category]}</span>
                  </div>
                  <h3>{finding.title}</h3>
                  <p>{finding.description}</p>
                  <div className="finding-block">
                    <h4>Recommendation</h4>
                    <p>{finding.recommendation}</p>
                  </div>
                  <div className="reviewer-question">
                    <h4>Reviewer question</h4>
                    <p>{finding.reviewerQuestion}</p>
                  </div>
                  {finding.evidence.length > 0 && (
                    <details className="evidence-details">
                      <summary>Evidence ({finding.evidence.length})</summary>
                      <ul className="evidence-items">
                        {finding.evidence.map((evidence, index) => (
                          <li key={`${evidence.type}-${evidence.id ?? index}`}>
                            <span className="evidence-type">{evidence.type}</span>
                            {evidence.url ? (
                              <a href={evidence.url} target="_blank" rel="noreferrer">
                                {evidence.summary ?? evidence.id ?? evidence.url}
                              </a>
                            ) : (
                              <span>{evidence.summary ?? evidence.id ?? evidence.type}</span>
                            )}
                            {evidence.snippet && (
                              <code className="evidence-snippet">{shorten(evidence.snippet)}</code>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {finding.sourceLinks.length > 0 && (
                    <p className="source-links">
                      {finding.sourceLinks.map((link) => (
                        <a key={link} href={link} target="_blank" rel="noreferrer">
                          Open source
                        </a>
                      ))}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
