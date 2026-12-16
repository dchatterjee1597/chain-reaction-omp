import "@vitejs/plugin-react/preamble";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";

const rootElement = document.getElementById("root");

if (rootElement === null) {
  throw new Error("React root element was not found");
}

async function bootstrap(root: HTMLElement): Promise<void> {
  if (
    location.pathname === "/join" &&
    !location.search &&
    location.hash.startsWith("#invite=")
  ) {
    const fragment = location.hash.slice(1);
    history.replaceState(null, "", "/join");
    const token = new URLSearchParams(fragment).get("invite");
    try {
      const response = await fetch("/api/invitations/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        redirect: "error",
      });
      const result: unknown = response.ok ? await response.json() : null;
      if (
        typeof result !== "object" ||
        result === null ||
        !("available" in result) ||
        result.available !== true
      ) {
        history.replaceState(null, "", "/join?state=unavailable");
      }
    } catch {
      history.replaceState(null, "", "/join?state=unavailable");
    }
  }
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap(rootElement);
