import type { PrContext } from '../../shared/types';
import { Badge } from './Badge';
import { EmptyState, Panel } from './Panel';

const STATUS_LABEL: Record<PrContext['changedFiles'][number]['status'], string> = {
  A: 'Added',
  M: 'Modified',
  D: 'Deleted',
  R: 'Renamed',
};

const STATUS_TONE = {
  A: 'success',
  M: 'accent',
  D: 'high',
  R: 'info',
} as const;

export function ChangedFilesPanel({ context }: { context: PrContext }) {
  const { changedFiles } = context;

  return (
    <Panel
      id="files-heading"
      title="Changed files"
      meta={String(changedFiles.length)}
      intro="Bounded file list from Bitbucket. Truncation is disclosed below."
    >
      <div className="file-flags">
        <Badge tone={context.diffAvailable ? 'success' : 'warning'}>
          {context.diffAvailable ? 'Diff retrieved' : 'Diff unavailable'}
        </Badge>
        {context.diffTruncated && <Badge tone="warning">Diff truncated</Badge>}
        {context.changedFilesTruncated && <Badge tone="warning">File list truncated</Badge>}
      </div>

      {changedFiles.length === 0 ? (
        <EmptyState>No changed files were retrieved.</EmptyState>
      ) : (
        <ul className="file-list">
          {changedFiles.map((file) => (
            <li key={file.path} className="file">
              <Badge tone={STATUS_TONE[file.status]}>{STATUS_LABEL[file.status]}</Badge>
              <code className="file-path">{file.path}</code>
              <span className="file-counts">
                <span className="additions">+{file.additions}</span>
                <span className="deletions">-{file.deletions}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
