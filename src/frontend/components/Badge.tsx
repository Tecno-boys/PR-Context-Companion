import type { ReactNode } from 'react';
import type { Confidence, RequirementStatus, Severity } from '../../shared/types';

export type Tone =
  | 'critical'
  | 'high'
  | 'medium'
  | 'low'
  | 'info'
  | 'success'
  | 'warning'
  | 'neutral'
  | 'accent';

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const SEVERITY_TONE: Record<Severity, Tone> = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'info',
};

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Info',
};

export function SeverityBadge({ severity, prefix }: { severity: Severity; prefix?: string }) {
  return (
    <Badge tone={SEVERITY_TONE[severity]}>
      {prefix ? `${prefix}: ${SEVERITY_LABEL[severity]}` : SEVERITY_LABEL[severity]}
    </Badge>
  );
}

export function ConfidenceBadge({ confidence }: { confidence: Confidence }) {
  return (
    <Badge tone={confidence === 'high' ? 'success' : confidence === 'medium' ? 'accent' : 'neutral'}>
      {`${confidence} confidence`}
    </Badge>
  );
}

const REQUIREMENT_STATUS: Record<RequirementStatus, { label: string; tone: Tone }> = {
  supported_by_change: { label: 'Supported by change', tone: 'success' },
  potential_gap: { label: 'Potential gap', tone: 'warning' },
  needs_human_verification: { label: 'Needs verification', tone: 'accent' },
  not_applicable: { label: 'Not applicable', tone: 'neutral' },
};

export function RequirementStatusBadge({ status }: { status: RequirementStatus }) {
  const meta = REQUIREMENT_STATUS[status];
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}
