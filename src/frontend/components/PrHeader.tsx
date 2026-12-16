import type { PrContext } from '../../shared/types';
import { Badge } from './Badge';
import { formatDate } from './format';

interface PrHeaderProps {
  context: PrContext;
  mode: 'forge' | 'mock';
}

export function PrHeader({ context, mode }: PrHeaderProps) {
  const { pullRequest: pr, repository } = context;
  const sourceBranch = pr.source.branch?.name ?? 'unknown';
  const targetBranch = pr.destination.branch?.name ?? pr.source.targetBranch ?? 'unknown';

  const changeParts: string[] = [];
  if (pr.changes?.files !== undefined) changeParts.push(`${pr.changes.files} files`);
  if (pr.changes?.additions !== undefined) changeParts.push(`+${pr.changes.additions}`);
  if (pr.changes?.deletions !== undefined) changeParts.push(`-${pr.changes.deletions}`);

  return (
    <section className="panel pr-header" aria-labelledby="pr-heading">
      <div className="pr-header-top">
        <span className="repo-name">{repository.fullName}</span>
        <div className="pr-header-badges">
          <Badge tone={mode === 'mock' ? 'warning' : 'success'}>
            {mode === 'mock' ? 'Preview mode' : 'Live data'}
          </Badge>
          <Badge tone={pr.state === 'OPEN' ? 'success' : 'neutral'}>{pr.state.toLowerCase()}</Badge>
        </div>
      </div>
      <h2 id="pr-heading">{pr.title}</h2>
      <p className="pr-key-row">
        <code>{pr.key}</code>
        {pr.author.displayName && <span> by {pr.author.displayName}</span>}
        <span> · updated {formatDate(pr.updatedAt)}</span>
      </p>
      <p className="panel-intro">
        {mode === 'mock'
          ? 'Sample data for local review. In Bitbucket, this panel reflects the open pull request.'
          : 'This review context is loaded from the current Bitbucket pull request.'}
      </p>
      <dl className="pr-meta">
        <div>
          <dt>Repository</dt>
          <dd>
            <code>{repository.fullName}</code>
          </dd>
        </div>
        <div>
          <dt>Pull request</dt>
          <dd>
            <code>#{pr.id}</code>
          </dd>
        </div>
        <div>
          <dt>Branches</dt>
          <dd>
            <code>{sourceBranch}</code> into <code>{targetBranch}</code>
          </dd>
        </div>
        {pr.reviewers && pr.reviewers.length > 0 && (
          <div>
            <dt>Reviewers</dt>
            <dd>{pr.reviewers.join(', ')}</dd>
          </div>
        )}
        {changeParts.length > 0 && (
          <div>
            <dt>Changes</dt>
            <dd>{changeParts.join(' · ')}</dd>
          </div>
        )}
      </dl>
      {pr.description && (
        <details className="pr-description">
          <summary>Pull request description</summary>
          <p>{pr.description}</p>
        </details>
      )}
      {pr.url && (
        <a className="external-link" href={pr.url} target="_blank" rel="noreferrer">
          Open in Bitbucket
        </a>
      )}
    </section>
  );
}
