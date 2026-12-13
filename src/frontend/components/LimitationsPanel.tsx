import type { ContextLimitation } from '../../shared/types';
import { Badge } from './Badge';
import { Panel } from './Panel';

const ACTION_HINTS: Record<NonNullable<ContextLimitation['action']>, string> = {
  'configure-app': 'An administrator must update the app configuration.',
  'select-site': 'Choose an Atlassian site in the connection banner.',
  'select-issue': 'Add the correct Jira issue key in the linked issues panel.',
  retry: 'Retry the request.',
  'check-permissions': 'Check the app permissions with your administrator.',
};

export interface LimitationsPanelProps {
  limitations: ContextLimitation[];
  onRetry: () => void;
}

export function LimitationsPanel({ limitations, onRetry }: LimitationsPanelProps) {
  if (limitations.length === 0) return null;

  return (
    <Panel
      id="limitations-heading"
      title="Limitations"
      meta={String(limitations.length)}
      intro="What could not be retrieved or is only partial. Missing data is not evidence that something is absent."
    >
      <ul className="limitation-list">
        {limitations.map((limitation, index) => (
          <li
            key={`${limitation.code}-${index}`}
            className={`limitation limitation-${limitation.severity}`}
          >
            <div className="limitation-head">
              <Badge tone={limitation.severity === 'warning' ? 'warning' : 'info'}>
                {limitation.severity}
              </Badge>
              <span className="limitation-source">{limitation.source}</span>
            </div>
            <p>{limitation.message}</p>
            {limitation.action && <p className="limitation-hint">{ACTION_HINTS[limitation.action]}</p>}
            {limitation.retryable && (
              <button type="button" className="link-button" onClick={onRetry}>
                Retry
              </button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
