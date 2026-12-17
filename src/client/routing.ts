export type AppRoute =
  "landing" | "private-host" | "admin" | "join" | "ui-preview" | "not-found";

export function resolveAppRoute(
  pathname: string,
  isDevelopment: boolean,
): AppRoute {
  if (pathname === "/" || pathname === "") {
    return "landing";
  }
  if (pathname === "/private-host" || pathname === "/private-host/")
    return "private-host";
  if (pathname === "/admin" || pathname === "/admin/") {
    return "admin";
  }
  if (pathname === "/join" || pathname === "/join/") {
    return "join";
  }
  if (
    isDevelopment &&
    (pathname === "/__ui-preview" || pathname === "/__ui-preview/")
  ) {
    return "ui-preview";
  }
  return "not-found";
}
