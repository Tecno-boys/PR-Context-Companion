import { describe, expect, it } from 'vitest';
import {
  extractAcceptanceCriteriaSection,
  extractKeywords,
  isValidIssueKey,
  mapIssueStatus,
  requirementsFromIssue,
  scoreBug,
  splitCriteria,
} from '../../src/integrations/jira/normalize';
import type { JiraIssue } from '../../src/shared/types';

describe('issue keys and status', () => {
  it('validates issue keys strictly', () => {
    expect(isValidIssueKey('PAY-101')).toBe(true);
    expect(isValidIssueKey('pay-101')).toBe(false);
    expect(isValidIssueKey('PAY-101/../x')).toBe(false);
    expect(isValidIssueKey('PAY-')).toBe(false);
  });

  it('maps statuses by category and name, never by guesswork', () => {
    expect(mapIssueStatus({ name: 'To Do', statusCategory: { key: 'new' } })).toBe('OPEN');
    expect(mapIssueStatus({ name: 'In Review', statusCategory: { key: 'indeterminate' } })).toBe('IN_PROGRESS');
    expect(mapIssueStatus({ name: 'Done', statusCategory: { key: 'done' } })).toBe('RESOLVED');
    expect(mapIssueStatus({ name: 'Closed', statusCategory: { key: 'done' } })).toBe('CLOSED');
    expect(mapIssueStatus({ name: 'Reopened', statusCategory: { key: 'new' } })).toBe('REOPENED');
    expect(mapIssueStatus(undefined)).toBe('OPEN');
  });
});

describe('acceptance criteria', () => {
  it('extracts a section from a description until the next heading', () => {
    const description = [
      'Intro text',
      '## Acceptance Criteria',
      '- Retries 3 times',
      '- Logs attempts',
      '## Notes',
      'Not criteria',
    ].join('\n');
    expect(extractAcceptanceCriteriaSection(description)).toBe('- Retries 3 times\n- Logs attempts');
  });

  it('supports inline "Acceptance criteria:" and returns undefined when absent', () => {
    expect(extractAcceptanceCriteriaSection('Acceptance criteria: works offline')).toBe('works offline');
    expect(extractAcceptanceCriteriaSection('Just a description')).toBeUndefined();
    expect(extractAcceptanceCriteriaSection(undefined)).toBeUndefined();
  });

  it('splits bullets, numbers and checkboxes and merges Given/When/Then', () => {
    const criteria = splitCriteria(['1. First', '- [ ] Second', 'Given a user', 'When they pay', 'Then it retries'].join('\n'));
    expect(criteria).toEqual(['First', 'Second', 'Given a user When they pay Then it retries']);
  });

  it('builds one unverified requirement per issue', () => {
    const issue = {
      key: 'PAY-1',
      summary: 'Retry captures',
      acceptanceCriteria: '- A\n- B',
    } as JiraIssue;
    const [req] = requirementsFromIssue(issue);
    expect(req).toMatchObject({ text: 'Retry captures', sourceIds: ['PAY-1'], acceptanceCriteria: ['A', 'B'], verified: false });
  });
});

describe('bug matching', () => {
  const source = { terms: extractKeywords('Retry failed payment captures', 6), projectKey: 'PAY', labels: ['payments'], components: ['capture'] };

  it('explains why a bug matched', () => {
    const match = scoreBug(
      { key: 'PAY-9', id: '9', summary: 'Payment capture retry loops forever', projectKey: 'PAY', labels: [], components: ['capture'] },
      source,
    );
    expect(match).toBeDefined();
    expect(match!.reasons.join(' ')).toMatch(/shares terms/);
    expect(match!.reasons.join(' ')).toMatch(/shared component: capture/);
    expect(match!.similarity).toBeGreaterThan(0);
    expect(match!.similarity).toBeLessThanOrEqual(1);
  });

  it('refuses to assert a relationship without concrete evidence', () => {
    const match = scoreBug(
      { key: 'UI-1', id: '1', summary: 'Button colour wrong in dark theme', projectKey: 'UI', labels: [], components: [] },
      source,
    );
    expect(match).toBeUndefined();
  });
});