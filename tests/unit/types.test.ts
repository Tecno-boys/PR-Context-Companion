/**
 * Unit tests for shared types.
 *
 * Ensures all TypeScript contracts are consistent across integrations,
 * frontend, and analysis layers.
 */
import { describe, it, expect } from 'vitest';
import type {
  PullRequest,
  Repository,
  JiraIssue,
  ConfluenceDocument,
  HistoricalBug,
  Requirement,
  RiskFinding,
  EvidenceReference,
  AnalysisResult,
  Severity,
  Confidence,
} from '../../src/shared/types';

describe('Shared Types', () => {
  describe('PullRequest', () => {
    it('has all required fields', () => {
      const pr: PullRequest = {
        id: 'pr-1',
        key: 'PRJ-123',
        title: 'Add login feature',
        state: 'OPEN',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
        author: { displayName: 'Alice', accountId: 'user1' },
        source: { branch: { name: 'feature/login' }, targetBranch: 'main' },
        destination: { branch: { name: 'main' } },
      };
      expect(pr.key).toBe('PRJ-123');
      expect(pr.state).toBe('OPEN');
    });
  });

  describe('Repository', () => {
    it('has required fields', () => {
      const repo: Repository = {
        id: 'repo-1',
        fullName: 'workspace/repo',
        name: 'repo',
        type: 'workspace',
      };
      expect(repo.fullName).toBe('workspace/repo');
    });
  });

  describe('JiraIssue', () => {
    it('has all required fields', () => {
      const issue: JiraIssue = {
        id: '12345',
        key: 'PRJ-123',
        summary: 'Add login feature',
        description: 'Users should be able to log in',
        status: 'OPEN',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
      };
      expect(issue.key).toBe('PRJ-123');
      expect(issue.status).toBe('OPEN');
    });
  });

  describe('ConfluenceDocument', () => {
    it('has required fields', () => {
      const doc: ConfluenceDocument = {
        id: 'page-1',
        title: 'Login Architecture',
        format: 'page',
      };
      expect(doc.title).toBe('Login Architecture');
    });
  });

  describe('HistoricalBug', () => {
    it('has required fields', () => {
      const bug: HistoricalBug = {
        id: 'BUG-1',
        key: 'PRJ-123',
        title: 'Login page redirect loop',
        status: 'CLOSED',
      };
      expect(bug.key).toBe('PRJ-123');
    });
  });

  describe('Requirement', () => {
    it('has all required fields', () => {
      const req: Requirement = {
        id: 'req-1',
        text: 'Users must be able to log in with username and password',
        source: 'Jira PRJ-123',
        sourceIds: ['PRJ-123'],
        acceptanceCriteria: ['User enters valid credentials', 'System authenticates user'],
        verified: false,
      };
      expect(req.text).toContain('username and password');
    });
  });

  describe('RiskFinding', () => {
    it('has all required fields', () => {
      const finding: RiskFinding = {
        id: 'f-1',
        category: 'requirement-mismatch',
        severity: 'high' as Severity,
        confidence: 'medium' as Confidence,
        title: 'Missing authentication implementation',
        description: 'The PR implements password check but not 2FA',
        recommendation: 'Add 2FA support',
        reviewerQuestion: 'Is 2FA required by the acceptance criteria?',
        evidence: [],
        sourceLinks: [],
      };
      expect(finding.id).toBe('f-1');
    });
  });

  describe('EvidenceReference', () => {
    it('has required fields', () => {
      const ref: EvidenceReference = {
        type: 'jira' as const,
        id: 'PRJ-123',
        url: 'https://your-domain.atlassian.net/browse/PRJ-123',
        summary: 'Jira issue for login feature',
        snippet: 'Add login feature',
      };
      expect(ref.type).toBe('jira');
    });
  });

  describe('AnalysisResult', () => {
    it('has all required fields', () => {
      const result: AnalysisResult = {
        analysisId: 'analysis-1',
        status: 'completed',
        overallRisk: 'medium',
        summary: 'Some analysis summary',
        limitations: ['Scaffold'],
        requirements: [],
        findings: [],
      };
      expect(result.analysisId).toBe('analysis-1');
      expect(result.status).toBe('completed');
    });
  });

  describe('Severity and Confidence', () => {
    it('accepts the documented values', () => {
      const severity: Severity = 'critical';
      const confidence: Confidence = 'high';
      expect(severity).toBe('critical');
      expect(confidence).toBe('high');
    });
  });
});
