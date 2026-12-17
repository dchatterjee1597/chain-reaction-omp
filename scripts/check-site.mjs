/* global process, URL, fetch, AbortSignal, console */
const origin = new URL(process.argv[2]);
if (
  origin.href !== origin.origin + "/" ||
  (origin.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(origin.hostname))
)
  throw Error("Provide only an HTTPS origin or local test server");
for (const [path, status, marker] of [
  ["/api/health", 200, "chain-reaction-omp"],
  ["/", 200, 'id="root"'],
  ["/privacy", 200, "Privacy"],
  ["/api/admin/overview", 403, "Administrator required"],
]) {
  const response = await fetch(new URL(path, origin), {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status !== status || !(await response.text()).includes(marker))
    throw Error("Unexpected response for " + path);
  if (
    path === "/" &&
    !response.headers
      .get("content-security-policy")
      ?.includes("frame-ancestors 'none'")
  )
    throw Error("Missing frame policy");
  console.log("OK", path, status);
}
