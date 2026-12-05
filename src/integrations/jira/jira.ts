/**
 * Jira integration.
 *
 * NOTE: Scaffold only. Real API calls will use Forge product REST API with
 * the Jira issue scope configured in manifest.yml. See docs/INTEGRATIONS.md.
 */
import type { HistoricalBug, JiraIssue, Requirement } from '../../shared/types';

export interface JiraApi {
  getIssue(issueKey: string): Promise<JiraIssue>;
  getIssueRequirements(issueKey: string): Promise<Requirement[]>;
  searchHistoricalBugs(query: string): Promise<HistoricalBug[]>;
}

/** Stub implementation that throws for now. */
export const jiraApi: JiraApi = {
  async getIssue(_issueKey: string): Promise<JiraIssue> {
    throw new Error('Jira integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
  async getIssueRequirements(_issueKey: string): Promise<Requirement[]> {
    throw new Error('Jira integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
  async searchHistoricalBugs(_query: string): Promise<HistoricalBug[]> {
    throw new Error('Jira integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
};
