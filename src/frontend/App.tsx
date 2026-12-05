import { useEffect, useState } from 'react';
import { invoke, view } from '@forge/bridge';
import type { AppBootstrap } from '../shared/types';

export interface AppProps {
  defaultPullRequestId?: string;
}

type ForgeContext = {
  extension?: {
    repository?: { uuid?: string };
    pullRequest?: { id?: number | string };
  };
};

const App = ({ defaultPullRequestId }: AppProps) => {
  const [bootstrap, setBootstrap] = useState<AppBootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadForgeContext() {
      try {
        const productContext = await view.getContext() as ForgeContext;
        const invocation = await invoke<AppBootstrap>('getBootstrap');
        const resolverBootstrap = 'body' in invocation ? invocation.body : invocation;

        if (!active) return;
        setBootstrap({
          ...resolverBootstrap,
          extension: {
            repositoryUuid: resolverBootstrap.extension.repositoryUuid
              ?? productContext.extension?.repository?.uuid,
            pullRequestId: resolverBootstrap.extension.pullRequestId
              ?? (productContext.extension?.pullRequest?.id === undefined
                ? undefined
                : String(productContext.extension.pullRequest.id)),
          },
        });
      } catch (error) {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : 'Forge context is unavailable outside Bitbucket.');
      }
    }

    void loadForgeContext();
    return () => { active = false; };
  }, []);

  const pullRequestId = defaultPullRequestId ?? bootstrap?.extension.pullRequestId;

  return (
    <div className="app-shell">
      <header className="app-header">
        <p className="eyebrow">REVIEW CONTEXT</p>
        <h1>PR Context Companion</h1>
        <p className="tagline">Every pull request deserves context.</p>
      </header>

      <main className="content">
        <section className="intro-card" aria-labelledby="companion-heading">
          <h2 id="companion-heading">Review companion ready</h2>
          {pullRequestId ? (
            <p className="context-line">Connected to pull request <code>#{pullRequestId}</code>.</p>
          ) : (
            <p className="context-line">Open this card from a Bitbucket pull request to attach review context.</p>
          )}
          <p>
            This foundation confirms the Forge card is loaded. It is read-only and never approves,
            rejects, merges, or edits a pull request.
          </p>
          {loadError && <p className="notice">Local preview: {loadError}</p>}
        </section>

        <section className="capability-grid" aria-label="Context capabilities">
          <article>
            <span className="status-dot ready" aria-hidden="true" />
            <h3>Bitbucket PR</h3>
            <p>Card context and read-only PR retrieval contract are ready.</p>
          </article>
          <article>
            <span className="status-dot planned" aria-hidden="true" />
            <h3>Jira context</h3>
            <p>Adapter contract exists; cross-product connection is a documented validation gate.</p>
          </article>
          <article>
            <span className="status-dot planned" aria-hidden="true" />
            <h3>Confluence docs</h3>
            <p>Adapter contract exists; no documents are claimed as retrieved yet.</p>
          </article>
          <article>
            <span className="status-dot planned" aria-hidden="true" />
            <h3>Evidence analysis</h3>
            <p>Shared contracts and safety rules are ready; analysis has not run.</p>
          </article>
        </section>
      </main>
    </div>
  );
};

export default App;
