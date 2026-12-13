import type { AtlassianConnectionStatus } from '../../shared/types';

export interface ConnectionBannerProps {
  status: AtlassianConnectionStatus | null;
  selectedSiteId?: string;
  onSelectSite: (siteId: string) => void;
}

export function ConnectionBanner({ status, selectedSiteId, onSelectSite }: ConnectionBannerProps) {
  if (!status) {
    return (
      <div className="connection-banner connection-unavailable" role="status">
        <p className="connection-title">Atlassian connection status unavailable</p>
        <p className="connection-note">
          Jira and Confluence context could not be checked. Bitbucket data may still be shown.
        </p>
      </div>
    );
  }

  if (status.state === 'not-connected') {
    return (
      <div className="connection-banner connection-warning" role="status">
        <p className="connection-title">Jira and Confluence are not connected</p>
        <p className="connection-note">
          Access is not configured or was denied. An administrator must configure app credentials, or you may need to re-authorize access.
        </p>
      </div>
    );
  }

  if (status.state === 'unavailable') {
    return (
      <div className="connection-banner connection-warning" role="status">
        <p className="connection-title">Jira and Confluence are unavailable</p>
        <p className="connection-note">The Atlassian connection could not be reached for this request.</p>
      </div>
    );
  }

  const sites = status.sites ?? [];
  const activeSiteId = selectedSiteId ?? status.selectedSiteId ?? '';
  const activeSite = sites.find((site) => site.id === status.selectedSiteId);

  return (
    <div className="connection-banner connection-connected">
      <div>
        <p className="connection-title">
          <span className="status-dot ready" aria-hidden="true" />
          {status.account?.displayName
            ? `Connected as ${status.account.displayName}`
            : 'Atlassian connected'}
        </p>
        <p className="connection-note">
          Read-only access to Jira and Confluence
          {activeSite ? ` on ${activeSite.name}` : ''}.
        </p>
      </div>
      {sites.length > 1 && (
        <label className="site-select">
          <span>Atlassian site</span>
          <select
            value={activeSiteId}
            onChange={(event) => onSelectSite(event.target.value)}
            aria-label="Atlassian site"
          >
            {!status.selectedSiteId && <option value="">Choose a site</option>}
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
