/**
 * Confluence integration.
 *
 * NOTE: Scaffold only. Real API calls will use Forge product REST API with
 * the Confluence content scope configured in manifest.yml. See docs/INTEGRATIONS.md.
 */
import type { ConfluenceDocument } from '../../shared/types';

export interface ConfluenceApi {
  getPage(pageId: string): Promise<ConfluenceDocument>;
  searchPages(query: string): Promise<ConfluenceDocument[]>;
}

/** Stub implementation that throws for now. */
export const confluenceApi: ConfluenceApi = {
  async getPage(_pageId: string): Promise<ConfluenceDocument> {
    throw new Error('Confluence integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
  async searchPages(_query: string): Promise<ConfluenceDocument[]> {
    throw new Error('Confluence integration not yet implemented. See docs/INTEGRATIONS.md.');
  },
};
