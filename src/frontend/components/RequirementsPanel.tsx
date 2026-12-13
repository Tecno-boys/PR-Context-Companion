import type { Requirement } from '../../shared/types';
import { Badge, RequirementStatusBadge } from './Badge';
import { EmptyState, Panel } from './Panel';

export interface RequirementsPanelProps {
  requirements: Requirement[];
  hasAnalysis: boolean;
}

export function RequirementsPanel({ requirements, hasAnalysis }: RequirementsPanelProps) {
  return (
    <Panel
      id="requirements-heading"
      title="Requirements"
      meta={hasAnalysis ? String(requirements.length) : undefined}
    >
      {!hasAnalysis ? (
        <EmptyState>Run analysis to compare requirements against the changed code.</EmptyState>
      ) : requirements.length === 0 ? (
        <EmptyState>No requirements could be extracted from the linked sources.</EmptyState>
      ) : (
        <ul className="requirement-list">
          {requirements.map((requirement) => (
            <li key={requirement.id} className="requirement">
              <div className="requirement-head">
                {requirement.status ? (
                  <RequirementStatusBadge status={requirement.status} />
                ) : (
                  <Badge tone={requirement.verified ? 'success' : 'warning'}>
                    {requirement.verified ? 'Verified' : 'Unverified'}
                  </Badge>
                )}
                <p className="requirement-text">{requirement.text}</p>
              </div>
              <p className="requirement-source">Source: {requirement.source}</p>
              {requirement.statusExplanation && (
                <p className="requirement-explanation">{requirement.statusExplanation}</p>
              )}
              {requirement.acceptanceCriteria.length > 0 && (
                <ul className="criteria-list">
                  {requirement.acceptanceCriteria.map((criterion, index) => (
                    <li key={index}>{criterion}</li>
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
