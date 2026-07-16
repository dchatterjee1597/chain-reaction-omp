export const API_SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

export const APPLICATION_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export const APPLICATION_SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": APPLICATION_CONTENT_SECURITY_POLICY,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

const MAX_JSON_BODY_BYTES = 2_048;

export type JsonBodyResult =
  | Readonly<{ status: "OK"; value: unknown }>
  | Readonly<{ status: "ERROR"; response: Response }>;

export function jsonResponse(
  value: unknown,
  status = 200,
  additionalHeaders?: HeadersInit,
): Response {
  const headers = new Headers(API_SECURITY_HEADERS);
  if (additionalHeaders !== undefined) {
    const extra = new Headers(additionalHeaders);
    extra.forEach((headerValue, name) => {
      headers.set(name, headerValue);
    });
  }
  return Response.json(value, { status, headers });
}

export function apiError(
  status: number,
  error: string,
  additionalHeaders?: HeadersInit,
): Response {
  return jsonResponse({ error }, status, additionalHeaders);
}

export function validateSameOrigin(request: Request): Response | null {
  const origin = request.headers.get("Origin");
  if (origin === null || origin !== new URL(request.url).origin) {
    return apiError(403, "Origin not allowed");
  }
  return null;
}

export async function readBoundedJson(
  request: Request,
): Promise<JsonBodyResult> {
  const contentType = request.headers.get("Content-Type");
  if (
    contentType?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
  ) {
    return { status: "ERROR", response: apiError(415, "JSON required") };
  }
  const declaredLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
    return { status: "ERROR", response: apiError(413, "Request too large") };
  }
  if (request.body === null) {
    return { status: "ERROR", response: apiError(400, "Invalid request") };
  }
  type ByteReadResult =
    | Readonly<{ done: true; value?: undefined }>
    | Readonly<{ done: false; value: Uint8Array }>;
  const reader = request.body.getReader() as unknown as Readonly<{
    read: () => Promise<ByteReadResult>;
    cancel: () => Promise<void>;
  }>;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const read = await reader.read();
    if (read.done) {
      break;
    }
    total += read.value.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      await reader.cancel();
      return { status: "ERROR", response: apiError(413, "Request too large") };
    }
    chunks.push(read.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return {
      status: "OK",
      value: JSON.parse(new TextDecoder().decode(bytes)) as unknown,
    };
  } catch {
    return { status: "ERROR", response: apiError(400, "Invalid request") };
  }
}

export function isExactObject(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const actualKeys = Object.keys(value);
  return (
    actualKeys.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function secureAssetResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(APPLICATION_SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
