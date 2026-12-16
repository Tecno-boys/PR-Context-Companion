import type { ReactNode } from 'react';

export interface PanelProps {
  id: string;
  title: string;
  meta?: string;
  intro?: string;
  children: ReactNode;
}

export function Panel({ id, title, meta, intro, children }: PanelProps) {
  return (
    <section className="panel" aria-labelledby={id}>
      <header className="panel-header">
        <h2 id={id}>{title}</h2>
        {meta && <span className="panel-meta">{meta}</span>}
      </header>
      {intro && <p className="panel-intro">{intro}</p>}
      {children}
    </section>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}
