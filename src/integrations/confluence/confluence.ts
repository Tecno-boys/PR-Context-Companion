/**
 * Confluence adapter (read-only).
 *
 * Fetches a page with a size-bounded plain-text body and runs bounded CQL
 * searches. Ranking policy lives in the context layer: directly linked pages
 * first, then pages mentioning the issue key, then keyword matches. A keyword
 * match is never presented as an authoritative requirement.
 */
import type { ConfluenceDocument } from '../../shared/types';
import type { AtlassianClient } from '../atlassian/client';
import { storageToText, truncateText } from '../atlassian/text';
import { IntegrationError } from '../errors';
import { sanitizeSearchTerm } from '../jira/normalize';

export const MAX_PAGE_BODY_CHARS = 6_000;
export const SEARCH_PAGE_SIZE = 25;
export const MAX_SEARCH_PAGES = 2;

export interface ConfluenceSearchOptions {
  /** Maximum documents returned across pages. */
  limit?: number;
}

export interface ConfluenceApi {
  getPage(pageId: string): Promise<ConfluenceDocument>;
  /** Search by free text (already-extracted terms or an issue key). No body is fetched. */
  searchPages(text: string, options?: ConfluenceSearchOptions): Promise<{ documents: ConfluenceDocument[]; truncated: boolean }>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' ? (v as Json) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const PAGE_ID = /^\d{1,20}$/;

/** Extract Confluence page IDs from URLs that belong to the given Atlassian site. */
export function extractPageIds(urls: string[], siteUrl: string): string[] {
  let siteHost: string;
  try {
    siteHost = new URL(siteUrl).host.toLowerCase();
  } catch {
    return [];
  }
  const ids = new Set<string>();
  for (const raw of urls) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.host.toLowerCase() !== siteHost) continue;
    const fromPath = url.pathname.match(/\/wiki\/(?:spaces\/[^/]+\/pages|pages)\/(\d{1,20})(?:\/|$)/);
    const id = fromPath?.[1] ?? url.searchParams.get('pageId') ?? undefined;
    if (id && PAGE_ID.test(id)) ids.add(id);
  }
  return [...ids];
}

/** Build a safe CQL query for page/blogpost text search. Returns undefined when no usable term remains. */
export function buildTextCql(text: string): string | undefined {
  const words = (text.match(/[A-Za-z0-9_-]{2,}/g) ?? []).map(sanitizeSearchTerm).filter(Boolean).slice(0, 8);
  if (words.length === 0) return undefined;
  return `type in (page, blogpost) AND text ~ "${words.join(' ')}" ORDER BY lastmodified DESC`;
}

export function createConfluenceApi(client: AtlassianClient): ConfluenceApi {
  function mapContent(raw: Json, siteUrl: string, withBody: boolean): ConfluenceDocument {
    const links = obj(raw._links);
    const base = str(links.base) ?? `${siteUrl.replace(/\/+$/, '')}/wiki`;
    const webui = str(links.webui);
    const ancestors = arr(raw.ancestors);
    const parent = obj(ancestors[ancestors.length - 1]);
    const storage = str(obj(obj(obj(raw.body).storage)).value);
    const body = withBody && storage !== undefined ? truncateText(storageToText(storage), MAX_PAGE_BODY_CHARS) : undefined;
    return {
      id: str(raw.id) ?? '',
      title: str(raw.title) ?? '',
      spaceKey: str(obj(raw.space).key),
      format: raw.type === 'blogpost' ? 'blogpost' : 'page',
      body: body?.text,
      bodyTruncated: body?.truncated || undefined,
      parent: str(parent.id) ? { id: str(parent.id), title: str(parent.title) } : undefined,
      url: webui ? `${base}${webui}` : undefined,
      lastModified: str(obj(raw.version).when),
    };
  }

  return {
    async getPage(pageId) {
      if (!PAGE_ID.test(pageId)) {
        throw new IntegrationError('invalid-input', 'confluence', 'A valid Confluence page ID is required.');
      }
      const [site, raw] = await Promise.all([
        client.site(),
        client.getJson<unknown>('confluence', `/wiki/rest/api/content/${pageId}`, {
          expand: 'body.storage,space,version,ancestors',
        }),
      ]);
      return mapContent(obj(raw), site.url, true);
    },

    async searchPages(text, { limit = 5 } = {}) {
      const cql = buildTextCql(text);
      if (!cql) return { documents: [], truncated: false };
      const site = await client.site();
      const documents: ConfluenceDocument[] = [];
      let truncated = false;
      for (let page = 0; page < MAX_SEARCH_PAGES && documents.length < limit; page += 1) {
        const raw = obj(
          await client.getJson<unknown>('confluence', '/wiki/rest/api/content/search', {
            cql,
            limit: Math.min(SEARCH_PAGE_SIZE, limit),
            start: page * Math.min(SEARCH_PAGE_SIZE, limit),
            expand: 'space,version',
          }),
        );
        const results = arr(raw.results);
        for (const entry of results) {
          if (documents.length >= limit) {
            truncated = true;
            break;
          }
          const doc = mapContent(obj(entry), site.url, false);
          if (doc.id) documents.push(doc);
        }
        const hasNext = str(obj(raw._links).next) !== undefined;
        if (!hasNext) break;
        if (documents.length >= limit) truncated = true;
      }
      return { documents, truncated };
    },
  };
}