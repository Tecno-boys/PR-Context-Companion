import type { ConfluenceDocument } from '../../shared/types';
import { Badge } from './Badge';
import { formatDate, shorten } from './format';
import { EmptyState, Panel } from './Panel';

const RELEVANCE_LABEL: Record<NonNullable<ConfluenceDocument['relevance']>, string> = {
  'linked-from-jira': 'Linked from Jira',
  'mentions-issue-key': 'Mentions issue key',
  'keyword-match': 'Keyword match',
};

export function ConfluencePanel({ documents }: { documents: ConfluenceDocument[] }) {
  return (
    <Panel
      id="confluence-heading"
      title="Confluence documents"
      meta={String(documents.length)}
      intro="Selected documents only. A keyword match is not authority over the requirement."
    >
      {documents.length === 0 ? (
        <EmptyState>No Confluence documents were retrieved for this pull request.</EmptyState>
      ) : (
        <ul className="document-list">
          {documents.map((document) => (
            <li key={document.id} className="document">
              <div className="document-head">
                {document.url ? (
                  <a href={document.url} target="_blank" rel="noreferrer">
                    {document.title}
                  </a>
                ) : (
                  <span>{document.title}</span>
                )}
                {document.relevance && (
                  <Badge tone={document.relevance === 'linked-from-jira' ? 'success' : 'info'}>
                    {RELEVANCE_LABEL[document.relevance]}
                  </Badge>
                )}
              </div>
              <p className="document-meta">
                {document.spaceKey && <span>Space {document.spaceKey}</span>}
                {document.lastModified && <span>Updated {formatDate(document.lastModified)}</span>}
                <span>{document.format}</span>
              </p>
              {document.body && <p className="document-body">{shorten(document.body, 280)}</p>}
              {document.bodyTruncated && (
                <p className="muted">The document body was shortened to a bounded excerpt.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
