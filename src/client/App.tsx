import { resolvePlaceholderRoute, type PlaceholderRoute } from "./routing";

interface RouteContent {
  eyebrow: string;
  title: string;
  description: string;
}

const ROUTE_CONTENT: Record<PlaceholderRoute, RouteContent> = {
  landing: {
    eyebrow: "Private multiplayer",
    title: "Chain Reaction",
    description:
      "The Cloudflare foundation is ready. Game sessions will arrive in the next implementation milestones.",
  },
  admin: {
    eyebrow: "Administrator",
    title: "Admin access placeholder",
    description:
      "Secure administrator authentication and room controls are deliberately deferred to Milestone 3.",
  },
  join: {
    eyebrow: "Guest access",
    title: "Join flow placeholder",
    description:
      "Invitation validation, approval, and lobby entry are not active in this bootstrap milestone.",
  },
  invite: {
    eyebrow: "Private invitation",
    title: "Invitation placeholder",
    description:
      "This route is refresh-safe. Token exchange and admission are deliberately deferred to Milestone 3.",
  },
  "not-found": {
    eyebrow: "Unknown route",
    title: "Page not found",
    description: "This address is not part of the private game application.",
  },
};

export function App() {
  const route = resolvePlaceholderRoute(window.location.pathname);
  const content = ROUTE_CONTENT[route];

  return (
    <main className="page-shell">
      <section className="placeholder-card" aria-labelledby="page-title">
        <div className="status-pill">
          <span aria-hidden="true" className="status-dot" />
          Milestone 0 · Foundation ready
        </div>
        <p className="eyebrow">{content.eyebrow}</p>
        <h1 id="page-title">{content.title}</h1>
        <p className="description">{content.description}</p>
        <nav aria-label="Placeholder routes" className="route-links">
          <a href="/">Home</a>
          <a href="/admin">Admin</a>
          <a href="/join">Join</a>
        </nav>
      </section>
    </main>
  );
}
