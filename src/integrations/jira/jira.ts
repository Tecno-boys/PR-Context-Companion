/**
 * Jira adapter (read-only).
 *
 * Retrieves an issue with acceptance-criteria source fields and linked issues,
 * remote links (for direct Confluence page discovery), a bounded historical
 * bug search, and a lightweight issue search for manual selection.
 * Network access is through `AtlassianClient`; Jira REST v3 only.
 */
import type {
  HistoricalBug,
  JiraIssue,
  JiraIssueSuggestion,
  JiraLinkedIssue,
  Requirement,
} from '../../shared/types';
import type { AtlassianClient } from '../atlassian/client';
import { adfToText, truncateText } from '../atlassian/text';
import { IntegrationError } from '../errors';
import {
  extractAcceptanceCriteriaSection,
  extractKeywords,
  isValidIssueKey,
  mapBugStatus,
  mapIssueStatus,
  requirementsFromIssue,
  sanitizeSearchTerm,
  scoreBug,
} from './normalize';

export const MAX_DESCRIPTION_CHARS = 20_000;
export const MAX_BUG_PAGES = 2;
export const BUG_PAGE_SIZE = 25;
export const MAX_HISTORICAL_BUGS = 5;

export interface HistoricalBugQuery {
  /** The issue under review: its key is excluded and its text drives matching. */
  issue: Pick<JiraIssue, 'key' | 'summary' | 'projectKey' | 'labels' | 'components'>;
  /** Additional keys to exclude (other issues linked to the same PR). */
  excludeKeys?: string[];
}

export interface JiraApi {
  getIssue(issueKey: string): Promise<JiraIssue>;
  getIssueRequirements(issueKey: string): Promise<Requirement[]>;
  getRemoteLinkUrls(issueKey: string): Promise<string[]>;
  searchHistoricalBugs(query: HistoricalBugQuery): Promise<{ bugs: HistoricalBug[]; truncated: boolean }>;
  searchIssues(text: string, limit?: number): Promise<JiraIssueSuggestion[]>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' ? (v as Json) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const BASE_FIELDS = [
  'summary', 'description', 'status', 'priority', 'issuetype', 'labels', 'assignee',
  'created', 'updated', 'project', 'components', 'parent', 'issuelinks',
];

function requireKey(key: string): string {
  if (!isValidIssueKey(key)) {
    throw new IntegrationError('invalid-input', 'jira', `"${key.slice(0, 40)}" is not a valid Jira issue key.`);
  }
  return key;
}

function mapLinks(raw: unknown, siteUrl: string): JiraLinkedIssue[] {
  const links: JiraLinkedIssue[] = [];
  for (const entry of arr(raw)) {
    const link = obj(entry);
    const type = obj(link.type);
    for (const direction of ['inward', 'outward'] as const) {
      const other = obj(link[`${direction}Issue`]);
      const key = str(other.key);
      if (!key) continue;
      const fields = obj(other.fields);
      links.push({
        key,
        relationship: str(type[direction]) ?? str(type.name) ?? 'relates to',
        direction,
        summary: str(fields.summary),
        statusName: str(obj(fields.status).name),
        issueType: str(obj(fields.issuetype).name),
        url: `${siteUrl}/browse/${key}`,
      });
    }
  }
  return links;
}

function acFieldText(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const text = value.map((v) => acFieldText(v) ?? '').filter(Boolean).join('\n');
    return text || undefined;
  }
  if (value && typeof value === 'object' && 'value' in (value as Json)) return str((value as Json).value);
  const text = adfToText(value).trim();
  return text === '' ? undefined : text;
}

export function createJiraApi(client: AtlassianClient): JiraApi {
  let acFieldIds: Promise<string[]> | undefined;

  /** Acceptance-criteria custom fields differ per site, so discover them by name. Failure degrades to none. */
  function getAcceptanceFieldIds(): Promise<string[]> {
    acFieldIds ??= client
      .getJson<unknown>('jira', '/rest/api/3/field')
      .then((fields) =>
        arr(fields)
          .map(obj)
          .filter((f) => f.custom === true && /acceptance\s+criteri/i.test(str(f.name) ?? ''))
          .map((f) => str(f.id))
          .filter((id): id is string => id !== undefined && /^customfield_\d+$/.test(id)),
      )
      .catch(() => []);
    return acFieldIds;
  }

  async function getIssue(issueKey: string): Promise<JiraIssue> {
    const key = requireKey(issueKey);
    const [site, acIds] = await Promise.all([client.site(), getAcceptanceFieldIds()]);
    const raw = obj(
      await client.getJson<unknown>('jira', `/rest/api/3/issue/${encodeURIComponent(key)}`, {
        fields: [...BASE_FIELDS, ...acIds].join(','),
      }),
    );
    const fields = obj(raw.fields);
    const siteUrl = site.url.replace(/\/+$/, '');

    const description = truncateText(adfToText(fields.description), MAX_DESCRIPTION_CHARS);
    let acceptanceCriteria: string | undefined;
    let acceptanceCriteriaSource: string | undefined;
    for (const id of acIds) {
      const text = acFieldText(fields[id]);
      if (text) {
        acceptanceCriteria = text;
        acceptanceCriteriaSource = `field:${id}`;
        break;
      }
    }
    if (!acceptanceCriteria) {
      const section = extractAcceptanceCriteriaSection(description.text);
      if (section) {
        acceptanceCriteria = section;
        acceptanceCriteriaSource = 'description-section';
      }
    }

    const priority = str(obj(fields.priority).name);
    const type = str(obj(fields.issuetype).name);
    const assignee = obj(fields.assignee);
    return {
      id: str(raw.id) ?? key,
      key: str(raw.key) ?? key,
      summary: str(fields.summary) ?? '',
      description: description.text || undefined,
      descriptionTruncated: description.truncated || undefined,
      status: mapIssueStatus(obj(fields.status) as { name?: unknown; statusCategory?: { key?: unknown } }),
      statusName: str(obj(fields.status).name),
      priority: priority ? { name: priority } : undefined,
      type: type ? { name: type } : undefined,
      labels: arr(fields.labels).filter((l): l is string => typeof l === 'string'),
      assignee: str(assignee.accountId) || str(assignee.displayName)
        ? { accountId: str(assignee.accountId), displayName: str(assignee.displayName) }
        : undefined,
      createdAt: str(fields.created) ?? '',
      updatedAt: str(fields.updated) ?? '',
      url: `${siteUrl}/browse/${str(raw.key) ?? key}`,
      projectKey: str(obj(fields.project).key),
      components: arr(fields.components).map((c) => str(obj(c).name)).filter((n): n is string => n !== undefined),
      parentKey: str(obj(fields.parent).key),
      acceptanceCriteria,
      acceptanceCriteriaSource,
      linkedIssues: mapLinks(fields.issuelinks, siteUrl),
    };
  }

  return {
    getIssue,

    async getIssueRequirements(issueKey) {
      return requirementsFromIssue(await getIssue(issueKey));
    },

    async getRemoteLinkUrls(issueKey) {
      const key = requireKey(issueKey);
      const raw = await client.getJson<unknown>('jira', `/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`);
      return arr(raw)
        .map((link) => str(obj(obj(link).object).url))
        .filter((url): url is string => url !== undefined);
    },

    async searchHistoricalBugs({ issue, excludeKeys = [] }) {
      const terms = [
        ...new Set([
          ...extractKeywords(issue.summary, 6),
          ...(issue.labels ?? []).map((l) => l.toLowerCase()),
          ...(issue.components ?? []).map((c) => c.toLowerCase()),
        ].map(sanitizeSearchTerm).filter((t) => t.length >= 3)),
      ].slice(0, 8);
      if (terms.length === 0) return { bugs: [], truncated: false };

      const excluded = [...new Set([issue.key, ...excludeKeys])].filter(isValidIssueKey);
      const jql =
        `issuetype = Bug AND key NOT IN (${excluded.map((k) => `"${k}"`).join(',')}) ` +
        `AND (${terms.map((t) => `text ~ "${t}"`).join(' OR ')}) ORDER BY updated DESC`;

      const source = {
        terms: extractKeywords(issue.summary, 10),
        projectKey: issue.projectKey,
        labels: issue.labels ?? [],
        components: issue.components ?? [],
      };

      const ranked: HistoricalBug[] = [];
      let nextPageToken: string | undefined;
      let truncated = false;
      for (let page = 1; page <= MAX_BUG_PAGES; page += 1) {
        const response = obj(
          await client.postJson<unknown>('jira', '/rest/api/3/search/jql', {
            jql,
            maxResults: BUG_PAGE_SIZE,
            fields: ['summary', 'status', 'priority', 'resolutiondate', 'project', 'labels', 'components'],
            ...(nextPageToken ? { nextPageToken } : {}),
          }),
        );
        const site = (await client.site()).url.replace(/\/+$/, '');
        for (const entry of arr(response.issues)) {
          const issueJson = obj(entry);
          const fields = obj(issueJson.fields);
          const key = str(issueJson.key);
          if (!key) continue;
          const match = scoreBug(
            {
              key,
              id: str(issueJson.id) ?? key,
              summary: str(fields.summary) ?? '',
              projectKey: str(obj(fields.project).key),
              labels: arr(fields.labels).filter((l): l is string => typeof l === 'string'),
              components: arr(fields.components).map((c) => str(obj(c).name)).filter((n): n is string => n !== undefined),
            },
            source,
          );
          if (!match) continue;
          const priority = str(obj(fields.priority).name);
          ranked.push({
            id: str(issueJson.id) ?? key,
            key,
            title: str(fields.summary) ?? '',
            status: mapBugStatus(obj(fields.status) as { name?: unknown; statusCategory?: { key?: unknown } }),
            severity: priority ? { name: priority } : undefined,
            relatedRequirement: issue.key,
            url: `${site}/browse/${key}`,
            similarity: match.similarity,
            matchReasons: match.reasons,
            resolvedAt: str(fields.resolutiondate),
          });
        }
        nextPageToken = str(response.nextPageToken);
        if (!nextPageToken) break;
        if (page === MAX_BUG_PAGES) truncated = true;
      }

      ranked.sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
      return { bugs: ranked.slice(0, MAX_HISTORICAL_BUGS), truncated };
    },

    async searchIssues(text, limit = 10) {
      const query = text.trim().slice(0, 80);
      if (query === '') return [];
      const site = (await client.site()).url.replace(/\/+$/, '');
      const toSuggestion = (entry: unknown): JiraIssueSuggestion | undefined => {
        const issue = obj(entry);
        const fields = obj(issue.fields);
        const key = str(issue.key);
        if (!key) return undefined;
        return {
          key,
          summary: str(fields.summary) ?? '',
          statusName: str(obj(fields.status).name),
          issueType: str(obj(fields.issuetype).name),
          url: `${site}/browse/${key}`,
        };
      };

      const asKey = query.toUpperCase();
      if (isValidIssueKey(asKey)) {
        try {
          const raw = await client.getJson<unknown>('jira', `/rest/api/3/issue/${encodeURIComponent(asKey)}`, {
            fields: 'summary,status,issuetype',
          });
          const suggestion = toSuggestion(raw);
          return suggestion ? [suggestion] : [];
        } catch (error) {
          if (!(error instanceof IntegrationError) || error.kind !== 'not-found') throw error;
          return [];
        }
      }

      const terms = (query.match(/[A-Za-z0-9_-]{2,}/g) ?? []).map(sanitizeSearchTerm).filter(Boolean).slice(0, 5);
      if (terms.length === 0) return [];
      const raw = obj(
        await client.postJson<unknown>('jira', '/rest/api/3/search/jql', {
          jql: `${terms.map((t) => `summary ~ "${t}"`).join(' AND ')} ORDER BY updated DESC`,
          maxResults: Math.min(Math.max(limit, 1), 25),
          fields: ['summary', 'status', 'issuetype'],
        }),
      );
      return arr(raw.issues).map(toSuggestion).filter((s): s is JiraIssueSuggestion => s !== undefined);
    },
  };
}