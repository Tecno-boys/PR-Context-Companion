import type { HistoricalBug } from '../../shared/types';
import { Badge } from './Badge';
import { formatDate } from './format';
import { EmptyState, Panel } from './Panel';

export function HistoricalBugsPanel({ bugs }: { bugs: HistoricalBug[] }) {
  return (
    <Panel
      id="bugs-heading"
      title="Historical bugs"
      meta={String(bugs.length)}
      intro="Similar past issues with the reasons they matched. A match is a prompt to check, not a prediction."
    >
      {bugs.length === 0 ? (
        <EmptyState>No historical bugs were retrieved for this pull request.</EmptyState>
      ) : (
        <ul className="bug-list">
          {bugs.map((bug) => (
            <li key={bug.id} className="bug">
              <div className="bug-head">
                {bug.url ? (
                  <a href={bug.url} target="_blank" rel="noreferrer">
                    {bug.key}
                  </a>
                ) : (
                  <code>{bug.key}</code>
                )}
                <span className="bug-title">{bug.title}</span>
                {bug.similarity !== undefined && (
                  <Badge tone={bug.similarity >= 0.75 ? 'warning' : 'info'}>
                    {`${Math.round(bug.similarity * 100)}% match`}
                  </Badge>
                )}
              </div>
              <p className="bug-meta">
                <Badge tone={bug.status === 'OPEN' ? 'warning' : 'neutral'}>{bug.status}</Badge>
                {bug.severity?.name && <span>Severity: {bug.severity.name}</span>}
                {bug.resolvedAt && <span>Resolved {formatDate(bug.resolvedAt)}</span>}
              </p>
              {bug.relatedRequirement && (
                <p className="bug-requirement">Related requirement: {bug.relatedRequirement}</p>
              )}
              {bug.matchReasons && bug.matchReasons.length > 0 && (
                <ul className="match-reasons">
                  {bug.matchReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
