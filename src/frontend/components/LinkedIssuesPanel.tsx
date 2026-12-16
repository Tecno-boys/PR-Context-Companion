import { useState, type FormEvent } from 'react';
import type { IssueKeyCandidate, JiraIssueSuggestion, PrContext } from '../../shared/types';
import { isValidIssueKey } from '../../integrations/jira/normalize';
import { Badge } from './Badge';
import { formatDate } from './format';
import { EmptyState, Panel } from './Panel';

const MAX_MANUAL_KEYS = 5;

const CANDIDATE_LABEL: Record<IssueKeyCandidate['status'], string> = {
  verified: 'Verified in Jira',
  'not-found-or-no-access': 'Not found or no access',
  forbidden: 'No permission',
  unchecked: 'Not checked',
  error: 'Lookup failed',
};

const CANDIDATE_TONE = {
  verified: 'success',
  'not-found-or-no-access': 'warning',
  forbidden: 'high',
  unchecked: 'neutral',
  error: 'high',
} as const;

export interface LinkedIssuesPanelProps {
  context: PrContext;
  manualKeys: string[];
  onAddManualKey: (key: string) => boolean;
  onSearchIssues: (query: string) => Promise<JiraIssueSuggestion[]>;
}

export function LinkedIssuesPanel({
  context,
  manualKeys,
  onAddManualKey,
  onSearchIssues,
}: LinkedIssuesPanelProps) {
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<JiraIssueSuggestion[]>([]);
  const [searching, setSearching] = useState(false);

  function tryAdd(key: string): boolean {
    const added = onAddManualKey(key);
    setMessage(
      added
        ? `Added ${key} to the lookup list.`
        : `${key} is already linked or the limit of ${MAX_MANUAL_KEYS} keys was reached.`,
    );
    if (added) {
      setQuery('');
      setSuggestions([]);
    }
    return added;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed === '') return;
    const upper = trimmed.toUpperCase();
    if (isValidIssueKey(upper)) {
      tryAdd(upper);
      return;
    }
    if (trimmed.length < 3) {
      setMessage('Enter at least 3 characters, or a full issue key such as PRJ-123.');
      return;
    }
    setSearching(true);
    setMessage(null);
    try {
      const found = await onSearchIssues(trimmed);
      setSuggestions(found);
      setMessage(
        found.length === 0 ? 'No matching Jira issues were found or accessible.' : null,
      );
    } catch {
      setMessage('The issue search failed. Enter the key directly instead.');
    } finally {
      setSearching(false);
    }
  }

  return (
    <Panel
      id="issues-heading"
      title="Linked Jira issues"
      meta={String(context.jiraIssues.length)}
      intro="Only explicitly linked or reviewer-supplied keys are used. Keys are never inferred."
    >
      <div className="subpanel">
        <h3>Key discovery</h3>
        {context.issueKeyCandidates.length === 0 ? (
          <p className="muted">
            No Jira keys were found in the PR title, description, source branch, or commits.
          </p>
        ) : (
          <ul className="candidate-list">
            {context.issueKeyCandidates.map((candidate) => (
              <li key={candidate.key} className="candidate">
                <code>{candidate.key}</code>
                <span className="candidate-sources">{candidate.sources.join(', ')}</span>
                <Badge tone={CANDIDATE_TONE[candidate.status]}>
                  {CANDIDATE_LABEL[candidate.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      {context.jiraIssues.length === 0 ? (
        <EmptyState>No linked Jira issues were retrieved.</EmptyState>
      ) : (
        <ul className="issue-list">
          {context.jiraIssues.map((issue) => (
            <li key={issue.key} className="issue">
              <div className="issue-head">
                {issue.url ? (
                  <a className="issue-key" href={issue.url} target="_blank" rel="noreferrer">
                    {issue.key}
                  </a>
                ) : (
                  <code className="issue-key">{issue.key}</code>
                )}
                <span className="issue-summary">{issue.summary}</span>
              </div>
              <div className="issue-meta">
                <Badge tone="accent">{issue.statusName ?? issue.status}</Badge>
                {issue.type?.name && <span>{issue.type.name}</span>}
                {issue.priority?.name && <span>Priority: {issue.priority.name}</span>}
                {issue.assignee?.displayName && <span>Assignee: {issue.assignee.displayName}</span>}
                <span>Updated {formatDate(issue.updatedAt)}</span>
              </div>
              {issue.linkedIssues && issue.linkedIssues.length > 0 && (
                <p className="issue-links">
                  Linked:{' '}
                  {issue.linkedIssues.map((linked, index) => (
                    <span key={linked.key}>
                      {index > 0 && ', '}
                      {linked.url ? (
                        <a href={linked.url} target="_blank" rel="noreferrer">
                          {linked.key}
                        </a>
                      ) : (
                        linked.key
                      )}{' '}
                      ({linked.relationship})
                    </span>
                  ))}
                </p>
              )}
              {(issue.description || issue.acceptanceCriteria) && (
                <details className="issue-details">
                  <summary>Issue details</summary>
                  {issue.description && <p>{issue.description}</p>}
                  {issue.acceptanceCriteria && (
                    <ul className="criteria-list">
                      {issue.acceptanceCriteria.split('\n').map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  )}
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      <form className="manual-form" onSubmit={handleSubmit}>
        <label htmlFor="issue-query">Add a Jira issue</label>
        <div className="manual-row">
          <input
            id="issue-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="PRJ-123 or summary text"
            maxLength={80}
          />
          <button type="submit" className="button" disabled={searching}>
            {searching ? 'Searching…' : 'Add'}
          </button>
        </div>
        <p className="form-hint">
          Enter an issue key directly or search by summary. Up to {MAX_MANUAL_KEYS} keys.
        </p>
        {manualKeys.length > 0 && (
          <p className="manual-keys">
            Manual keys: {manualKeys.map((key) => <code key={key}>{key}</code>)}
          </p>
        )}
        {message && (
          <p className="form-message" role="status">
            {message}
          </p>
        )}
      </form>

      {suggestions.length > 0 && (
        <ul className="suggestion-list">
          {suggestions.map((suggestion) => (
            <li key={suggestion.key} className="suggestion">
              <div>
                <code>{suggestion.key}</code>
                <span>{suggestion.summary}</span>
                {suggestion.statusName && <span className="muted">{suggestion.statusName}</span>}
              </div>
              <button type="button" className="button" onClick={() => tryAdd(suggestion.key)}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
