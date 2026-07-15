export type PlaceholderRoute =
  "landing" | "admin" | "join" | "invite" | "not-found";

const INVITE_ROUTE = /^\/join\/[^/]+\/?$/u;

export function resolvePlaceholderRoute(pathname: string): PlaceholderRoute {
  if (pathname === "/" || pathname === "") {
    return "landing";
  }

  if (pathname === "/admin" || pathname === "/admin/") {
    return "admin";
  }

  if (pathname === "/join" || pathname === "/join/") {
    return "join";
  }

  if (INVITE_ROUTE.test(pathname)) {
    return "invite";
  }

  return "not-found";
}
