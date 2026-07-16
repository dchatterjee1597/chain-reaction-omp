import type { ReactNode } from "react";

export function PageLayout({
  eyebrow,
  title,
  description,
  children,
  wide = false,
}: Readonly<{
  eyebrow: string;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}>) {
  return (
    <main className="page-shell">
      <section className={wide ? "app-panel app-panel--wide" : "app-panel"}>
        <header className="page-header">
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          {description === undefined ? null : (
            <p className="description">{description}</p>
          )}
        </header>
        {children}
      </section>
    </main>
  );
}

export function SectionCard({
  title,
  description,
  children,
  tone = "default",
}: Readonly<{
  title: string;
  description?: string;
  children: ReactNode;
  tone?: "default" | "quiet" | "danger";
}>) {
  return (
    <section className={`section-card section-card--${tone}`}>
      <div className="section-heading">
        <h2>{title}</h2>
        {description === undefined ? null : <p>{description}</p>}
      </div>
      {children}
    </section>
  );
}

export function AppFooter() {
  return (
    <footer className="app-footer">
      <a href="/">Private game home</a>
    </footer>
  );
}
