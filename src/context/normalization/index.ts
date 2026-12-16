/**
 * Context normalization (pure helpers).
 *
 * Canonical context *retrieval* lives in `src/context/retrieve.ts`
 * (`retrieveContext`), which calls the factory-created integration
 * adapters and already returns a fully-populated `PrContext` with
 * truncation flags and limitations. This module provides the pure,
 * testable normalizers used to coerce raw API payloads into the shared
 * shapes, plus requirement extraction from normalized Jira/Confluence
 * entities for the analysis pipeline.
 *
 * Responsibilities:
 * - Type coercion and defaulting for missing fields
 * - Size bounding helpers (`truncate`) for prompt payloads
 * - Provenance: every normalized item keeps its original IDs/URLs so
 *   downstream evidence validation can verify citations
 */
import type {
  PullRequest,
  Repository,
  JiraIssue,
  ConfluenceDocument,
  HistoricalBug,
  Requirement,
} from '../../shared/types';
import {
  mapIssueStatus,
  mapBugStatus,
  extractAcceptanceCriteriaSection,
  splitCriteria,
} from '../../integrations/jira/normalize';

// ---------------------------------------------------------------------------
// Limits (prompt-size bounding for the analysis pipeline)
// ---------------------------------------------------------------------------

/** Maximum characters of diff text to include in an analysis prompt. */
export const MAX_DIFF_CHARS = 120_000;

/** Maximum characters of Confluence body text per document sent to a model. */
export const MAX_CONFLUENCE_BODY_CHARS = 8_000;

/** Maximum characters of Jira description per issue sent to a model. */
export const MAX_JIRA_DESCRIPTION_CHARS = 8_000;

/** Truncation marker appended when content is cut. */
export const TRUNCATION_MARKER = ' … [truncated]';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Truncate a string to maxChars, appending a truncation marker if cut. */
export function truncate(text: string, maxChars: number): { value: string; truncated: boolean } {
  if (text.length <= maxChars) return { value: text, truncated: false };
  return { value: text.slice(0, maxChars - TRUNCATION_MARKER.length) + TRUNCATION_MARKER, truncated: true };
}

/** Coerce a value to string or undefined. */
function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Coerce a value to number or default. */
function asNumber(value: unknown, defaultValue = 0): number {
  return typeof value === 'number' ? value : defaultValue;
}

/** Truncate diff text to the prompt-size limit. */
export function truncateDiff(diffText: string): string {
  const { value } = truncate(diffText, MAX_DIFF_CHARS);
  return value;
}

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

/** Normalize a raw Bitbucket pull request into the shared type. */
export function normalizePullRequest(raw: Record<string, unknown>): PullRequest {
  const source = raw.source as Record<string, unknown> | undefined;
  const destination = raw.destination as Record<string, unknown> | undefined;
  const author = raw.author as Record<string, unknown> | undefined;
  const sourceBranch = source?.branch as Record<string, unknown> | undefined;
  const destinationBranch = destination?.branch as Record<string, unknown> | undefined;
  const reviewers = Array.isArray(raw.reviewers) ? raw.reviewers.map(r => String(r)).filter(Boolean) : undefined;

  // Extract Jira issue keys from Bitbucket's linked issue fields (if present)
  const linkedIssueKeys: string[] = [];
  const possibleLinks = ['jiraIssueKeys', 'linkedIssueKeys', 'linked_issues', 'jira_issues'];
  for (const key of possibleLinks) {
    const val = raw[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && /^[A-Z]+-\d+$/.test(item)) {
          linkedIssueKeys.push(item);
        } else if (typeof item === 'object' && item !== null && 'key' in item && typeof (item as Record<string, unknown>).key === 'string') {
          linkedIssueKeys.push((item as Record<string, unknown>).key as string);
        }
      }
    }
  }

  // Also extract from PR description/branch name heuristically as a fallback.
  // (Canonical retrieval uses `discoverIssueKeys` in src/context/issue-keys.ts;
  // this pure helper is kept for tests and offline/fixture normalization.)
  const description = asString(raw.description) ?? '';
  const branchName = asString(sourceBranch?.name) ?? '';
  const keyRegex = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
  for (const match of description.matchAll(keyRegex)) {
    linkedIssueKeys.push(match[1]);
  }
  for (const match of branchName.matchAll(keyRegex)) {
    linkedIssueKeys.push(match[1]);
  }
  const uniqueKeys = [...new Set(linkedIssueKeys)];

  return {
    id: asString(raw.id) ?? '',
    key: asString(raw.key) ?? '',
    title: asString(raw.title) ?? '',
    description: description || undefined,
    state: (raw.state as PullRequest['state']) ?? 'OPEN',
    createdAt: asString(raw.createdAt) ?? new Date().toISOString(),
    updatedAt: asString(raw.updatedAt) ?? new Date().toISOString(),
    author: {
      displayName: asString(author?.displayName) ?? undefined,
      accountId: asString(author?.accountId) ?? undefined,
    },
    source: {
      branch: sourceBranch ? { name: asString(sourceBranch?.name) ?? undefined } : undefined,
      targetBranch: asString(sourceBranch?.name) ?? undefined,
    },
    destination: {
      branch: destinationBranch ? { name: asString(destinationBranch?.name) ?? undefined } : undefined,
    },
    reviewers: reviewers?.length ? reviewers : undefined,
    linkedIssueKeys: uniqueKeys.length ? uniqueKeys : undefined,
    url: asString(raw.url) ?? undefined,
    changes: raw.changes ? {
      pullRequestId: asString((raw.changes as Record<string, unknown>).pullRequestId),
      files: asNumber((raw.changes as Record<string, unknown>).files),
      additions: asNumber((raw.changes as Record<string, unknown>).additions),
      deletions: asNumber((raw.changes as Record<string, unknown>).deletions),
    } : undefined,
  };
}

/** Normalize a raw Bitbucket repository into the shared type. */
export function normalizeRepository(raw: Record<string, unknown>): Repository {
  const project = raw.project as Record<string, unknown> | undefined;
  return {
    id: asString(raw.uuid) ?? asString(raw.id) ?? '',
    fullName: asString(raw.full_name) ?? asString(raw.fullName) ?? '',
    name: asString(raw.name) ?? '',
    project: asString(project?.key) ?? asString(raw.project) ?? undefined,
    type: (raw.type as Repository['type']) ?? 'repo',
  };
}

/** Normalize a raw Jira issue into the shared type. */
export function normalizeJiraIssue(raw: Record<string, unknown>): JiraIssue {
  const fields = raw.fields as Record<string, unknown> | undefined;
  const status = fields?.status as Record<string, unknown> | undefined;
  const priority = fields?.priority as Record<string, unknown> | undefined;
  const issuetype = fields?.issuetype as Record<string, unknown> | undefined;
  const assignee = fields?.assignee as Record<string, unknown> | undefined;
  const labels = Array.isArray(fields?.labels) ? fields.labels.filter(l => typeof l === 'string') as string[] : [];

  const { value: description, truncated: descTruncated } = truncate(
    asString(fields?.description) ?? '',
    MAX_JIRA_DESCRIPTION_CHARS,
  );

  return {
    id: asString(raw.id) ?? '',
    key: asString(raw.key) ?? '',
    summary: asString(fields?.summary) ?? '',
    description: description || undefined,
    status: mapIssueStatus(status as Parameters<typeof mapIssueStatus>[0]),
    priority: priority?.name ? { name: asString(priority.name) ?? undefined } : undefined,
    type: issuetype?.name ? { name: asString(issuetype.name) ?? undefined } : undefined,
    labels: labels.length ? labels : undefined,
    assignee: assignee ? {
      accountId: asString(assignee.accountId) ?? undefined,
      displayName: asString(assignee.displayName) ?? undefined,
    } : undefined,
    createdAt: asString(fields?.created) ?? new Date().toISOString(),
    updatedAt: asString(fields?.updated) ?? new Date().toISOString(),
    url: asString(raw.self) ?? undefined,
    acceptanceCriteria: extractAcceptanceCriteriaSection(description),
    descriptionTruncated: descTruncated,
  };
}

/** Normalize a raw Confluence document into the shared type. */
export function normalizeConfluenceDocument(raw: Record<string, unknown>): ConfluenceDocument {
  const space = raw.space as Record<string, unknown> | undefined;
  const body = raw.body as Record<string, unknown> | undefined;
  const parent = raw.parent as Record<string, unknown> | undefined;

  // Confluence returns body in storage format; take the 'value' field
  let bodyText = '';
  if (body?.storage && typeof body.storage === 'object' && 'value' in body.storage) {
    bodyText = asString((body.storage as Record<string, unknown>).value) ?? '';
  } else if (body?.view && typeof body.view === 'object' && 'value' in body.view) {
    bodyText = asString((body.view as Record<string, unknown>).value) ?? '';
  } else if (body?.export_view && typeof body.export_view === 'object' && 'value' in body.export_view) {
    bodyText = asString((body.export_view as Record<string, unknown>).value) ?? '';
  }

  const { value, truncated } = truncate(bodyText, MAX_CONFLUENCE_BODY_CHARS);

  return {
    id: asString(raw.id) ?? '',
    title: asString(raw.title) ?? '',
    spaceKey: asString(space?.key) ?? undefined,
    format: (raw.type as ConfluenceDocument['format']) ?? 'page',
    body: value || undefined,
    parent: parent ? { id: asString(parent.id) ?? undefined, title: asString(parent.title) ?? undefined } : undefined,
    url: asString((raw._links as Record<string, unknown>)?.webui) ?? undefined,
    bodyTruncated: truncated,
  };
}

/** Normalize a raw Jira issue into a HistoricalBug. */
export function normalizeHistoricalBug(raw: Record<string, unknown>): HistoricalBug {
  const fields = raw.fields as Record<string, unknown> | undefined;
  const status = fields?.status as Record<string, unknown> | undefined;
  const severity = fields?.severity as Record<string, unknown> | undefined;
  return {
    id: asString(raw.id) ?? '',
    key: asString(raw.key) ?? '',
    title: asString(fields?.summary) ?? '',
    status: mapBugStatus(status as Parameters<typeof mapBugStatus>[0]),
    severity: severity?.name ? { name: asString(severity.name) ?? undefined } : undefined,
    relatedRequirement: undefined,
    url: asString((raw._links as Record<string, unknown>)?.self) ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Requirement extraction from normalized entities
// ---------------------------------------------------------------------------

/** Extract requirements from a normalized Jira issue.
 * Uses the dedicated acceptance-criteria field when retrieval found one
 * (see `extractAcceptanceCriteriaSection`), falling back to parsing the
 * description text. */
export function extractRequirementsFromJira(issue: JiraIssue): Requirement[] {
  const requirements: Requirement[] = [];
  const desc = issue.description ?? '';

  // Acceptance criteria: dedicated field first, then description patterns.
  let criteria = splitCriteria(issue.acceptanceCriteria);
  if (criteria.length === 0) {
    const acMatches = desc.match(/(?:acceptance criteria|AC|Definition of Done)[:\n]([\s\S]+?)(?:\n\n|\n[A-Z]|$)/i);
    if (acMatches) {
      criteria = acMatches[1]
        .split('\n')
        .map((l: string) => l.trim().replace(/^[-*•]\s*/, ''))
        .filter(Boolean);
    }
  }

  // Also split by "Requirement:" or "User story:" headers
  const reqMatches = desc.matchAll(/(?:requirement|user story|as a)[^:\n]*[:\n]([^\n]+)/gi);
  for (const match of reqMatches) {
    const text = match[1].trim();
    if (text) {
      requirements.push({
        id: `req-${requirements.length + 1}`,
        text,
        source: `Jira ${issue.key}`,
        sourceIds: [issue.key, issue.id].filter(Boolean),
        acceptanceCriteria: criteria,
        verified: false,
      });
    }
  }

  // If no structured requirements found, use the summary as a fallback
  if (requirements.length === 0 && issue.summary) {
    requirements.push({
      id: `req-${requirements.length + 1}`,
      text: issue.summary,
      source: `Jira ${issue.key}`,
      sourceIds: [issue.key, issue.id].filter(Boolean),
      acceptanceCriteria: criteria,
      verified: false,
    });
  }

  return requirements;
}

/** Extract requirements from a normalized Confluence document body. */
export function extractRequirementsFromConfluence(doc: ConfluenceDocument): Requirement[] {
  const requirements: Requirement[] = [];
  const body = doc.body ?? '';
  const headingMatches = body.matchAll(/<h[1-3]>([^<]+)<\/h[1-3]>/gi);
  for (const match of headingMatches) {
    const text = match[1].trim();
    if (/(requirement|acceptance|specification|spec|user story)/i.test(text)) {
      requirements.push({
        id: `req-${requirements.length + 1}`,
        text,
        source: `Confluence ${doc.title}`,
        sourceIds: [doc.id, doc.title].filter(Boolean),
        acceptanceCriteria: [],
        verified: false,
      });
    }
  }
  return requirements;
}
