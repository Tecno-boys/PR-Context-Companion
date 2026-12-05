/**
 * Unit tests for analysis functions.
 */
import { describe, it, expect } from 'vitest';
import {
  extractRequirements,
} from '../../src/analysis/requirement-extraction';
import { parseDiff, summarizeChanges } from '../../src/analysis/diff-analysis';
import { buildFinding } from '../../src/analysis/risk-classification';

describe('Analysis - Requirement Extraction', () => {
  it('extracts requirements from text', () => {
    const text = `
      Requirement: User must be able to log in
      Requirement: System must validate credentials
    `;
    const reqs = extractRequirements(text);
    expect(reqs.length).toBeGreaterThanOrEqual(2);
    expect(reqs[0].text).toContain('log in');
  });

  it('returns empty array for empty text', () => {
    const reqs = extractRequirements('');
    expect(reqs).toEqual([]);
  });
});

describe('Analysis - Diff Analysis', () => {
  it('parses empty diff', () => {
    const changes = parseDiff('');
    expect(changes).toEqual([]);
  });

  it('summarizes changes', () => {
    const summary = summarizeChanges([
      { filePath: 'src/login.ts', changeType: 'added', additions: 50, deletions: 0, hunks: [] },
    ]);
    expect(summary).toContain('src/login.ts');
  });
});

describe('Analysis - Risk Classification', () => {
  it('builds a finding with all required fields', () => {
    const finding = buildFinding(
      'f-1',
      'requirement-mismatch',
      'high',
      'medium',
      'Missing 2FA',
      '2FA not implemented',
      'Add 2FA',
      'Is 2FA required?',
      [],
      []
    );
    expect(finding.id).toBe('f-1');
    expect(finding.category).toBe('requirement-mismatch');
    expect(finding.severity).toBe('high');
    expect(finding.confidence).toBe('medium');
  });
});
