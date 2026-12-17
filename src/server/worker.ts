import { PRIMARY_ROOM_NAME } from "../shared/constants";
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_MAX_AGE_SECONDS,
  GUEST_COOKIE_NAME,
  GUEST_SESSION_MAX_AGE_SECONDS,
  INVITATION_COOKIE_NAME,
  INVITATION_SESSION_MAX_AGE_SECONDS,
  parseCookies,
  serializeExpiredCookie,
  serializeSecureCookie,
} from "./security/cookies";
import {
  createAdministratorLoginCredential,
  createAdmissionCredential,
  createSignedCredential,
  derivePrivacyKey,
  safelyEqualSecret,
  verifySignedCredential,
} from "./security/credentials";
import { verifyPasswordHash } from "./security/password";
import {
  apiError,
  isExactObject,
  jsonResponse,
  readBoundedJson,
  secureAssetResponse,
  validateSameOrigin,
} from "./http";
import type { SecurityMutationResult } from "./security/rpc";
import {
  INTERNAL_ADMIN_VERIFIER_HEADER,
  INTERNAL_GUEST_VERIFIER_HEADER,
  INTERNAL_INVITATION_VERIFIER_HEADER,
} from "./realtime/internal-auth";

import { publicEndpoint } from "./public-lobby";
export { PublicLobby } from "./public-lobby";
export { GameRoom } from "./game-room";

type RoomStub = ReturnType<Env["GAME_ROOM"]["getByName"]>;

type RequestVerifiers = Readonly<{
  adminVerifier: string | null;
  guestVerifier: string | null;
  invitationVerifier: string | null;
}>;

function roomStub(env: Env): RoomStub {
  return env.GAME_ROOM.getByName(PRIMARY_ROOM_NAME);
}

function decodeOpaqueRouteSegment(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value);
    return decoded.length >= 1 &&
      decoded.length <= 128 &&
      !decoded.includes("/")
      ? decoded
      : null;
  } catch {
    return null;
  }
}

function healthResponse(request: Request): Response {
  if (request.method !== "GET") {
    return apiError(405, "Method not allowed");
  }
  return jsonResponse({
    status: "ok",
    service: "chain-reaction-omp",
    milestone: 8,
  });
}

async function webSocketResponse(
  request: Request,
  env: Env,
): Promise<Response> {
  if (
    request.method !== "GET" ||
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
  ) {
    return apiError(426, "WebSocket upgrade required");
  }
  const originError = validateSameOrigin(request);
  if (originError !== null) {
    return originError;
  }
  const verifiers = await requestVerifiers(request, env);
  const internalHeaders = new Headers({
    Origin: new URL(request.url).origin,
    Upgrade: "websocket",
  });
  if (verifiers.adminVerifier !== null) {
    internalHeaders.set(
      INTERNAL_ADMIN_VERIFIER_HEADER,
      verifiers.adminVerifier,
    );
  }
  if (verifiers.guestVerifier !== null) {
    internalHeaders.set(
      INTERNAL_GUEST_VERIFIER_HEADER,
      verifiers.guestVerifier,
    );
  }
  if (verifiers.invitationVerifier !== null) {
    internalHeaders.set(
      INTERNAL_INVITATION_VERIFIER_HEADER,
      verifiers.invitationVerifier,
    );
  }
  return roomStub(env).fetch(
    new Request("https://room.internal/api/ws", {
      method: "GET",
      headers: internalHeaders,
    }),
  );
}

async function requestVerifiers(
  request: Request,
  env: Env,
): Promise<RequestVerifiers> {
  const cookies = parseCookies(request.headers.get("Cookie"));
  if (cookies === null) {
    return {
      adminVerifier: null,
      guestVerifier: null,
      invitationVerifier: null,
    };
  }
  const [adminVerifier, guestVerifier, invitationVerifier] = await Promise.all([
    verifyCookie(cookies.get(ADMIN_COOKIE_NAME), "ADMIN", env),
    verifyCookie(cookies.get(GUEST_COOKIE_NAME), "GUEST", env),
    verifyCookie(cookies.get(INVITATION_COOKIE_NAME), "INVITATION", env),
  ]);
  return { adminVerifier, guestVerifier, invitationVerifier };
}

async function verifyCookie(
  credential: string | undefined,
  kind: "ADMIN" | "GUEST" | "INVITATION",
  env: Env,
): Promise<string | null> {
  return credential === undefined
    ? null
    : verifySignedCredential(credential, kind, env.SESSION_SIGNING_KEY);
}

async function privacyKey(request: Request, env: Env): Promise<string | null> {
  return derivePrivacyKey(
    request.headers.get("CF-Connecting-IP"),
    env.SESSION_SIGNING_KEY,
  );
}

function mutationResponse(result: SecurityMutationResult): Response {
  if (result.status === "TECHNICAL_UNAVAILABLE") {
    return apiError(503, "Service temporarily unavailable");
  }
  if (result.status === "OK") {
    return jsonResponse({
      status: "ok",
      roomRevision: result.roomRevision,
      participantId: result.participantId,
      pendingAdmissionId: result.pendingAdmissionId,
      revokedParticipantId: result.revokedParticipantId,
      replayed: result.replayed,
    });
  }
  if (result.code === "UNAUTHENTICATED" || result.code === "ADMIN_REQUIRED") {
    return apiError(401, "Authentication required");
  }
  if (
    result.code === "RATE_LIMITED" ||
    result.code === "RESUBMISSION_COOLDOWN"
  ) {
    return apiError(429, "Request unavailable", {
      "Retry-After": String(Math.max(1, result.retryAfterSeconds)),
    });
  }
  if (result.code === "INVALID_REQUEST" || result.code === "INVALID_USERNAME") {
    return apiError(400, "Invalid request");
  }
  if (
    result.code === "PARTICIPANT_NOT_FOUND" ||
    result.code === "PENDING_ADMISSION_NOT_FOUND"
  ) {
    return apiError(404, "Resource not found");
  }
  return apiError(409, "Request conflicts with current room state");
}

async function requireJsonMutation(
  request: Request,
): Promise<Readonly<{ value: unknown }> | Response> {
  const originError = validateSameOrigin(request);
  if (originError !== null) {
    return originError;
  }
  const body = await readBoundedJson(request);
  return body.status === "OK" ? { value: body.value } : body.response;
}

async function adminLogin(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (typeof parsed.value !== "object" || parsed.value === null) {
    return apiError(400, "Invalid request");
  }
  const loginBody = parsed.value as Record<string, unknown>;
  const actionBody = isExactObject(loginBody, ["clientActionId", "passphrase"]);
  if (
    !actionBody ||
    typeof loginBody.passphrase !== "string" ||
    typeof loginBody.clientActionId !== "string" ||
    loginBody.clientActionId.length < 1 ||
    loginBody.clientActionId.length > 128
  ) {
    return apiError(400, "Invalid request");
  }
  const requestPrivacyKey = await privacyKey(request, env);
  if (requestPrivacyKey === null) {
    return apiError(503, "Authentication unavailable");
  }
  const room = roomStub(env);
  const rate = await room.getAdminLoginRateLimit(requestPrivacyKey);
  if (rate.status === "TECHNICAL_UNAVAILABLE") {
    return apiError(503, "Authentication unavailable");
  }
  if (!rate.allowed) {
    return apiError(429, "Authentication failed", {
      "Retry-After": String(Math.max(1, rate.retryAfterSeconds)),
    });
  }
  let verified: boolean;
  try {
    verified = await verifyPasswordHash(
      loginBody.passphrase,
      env.ADMIN_PASSWORD_HASH,
    );
  } catch {
    verified = false;
  }
  if (!verified) {
    const failure = await room.recordAdminLoginFailure(requestPrivacyKey);
    const headers =
      failure.status === "OK" && !failure.allowed
        ? { "Retry-After": String(Math.max(1, failure.retryAfterSeconds)) }
        : undefined;
    return apiError(
      failure.status === "OK" && !failure.allowed ? 429 : 401,
      "Authentication failed",
      headers,
    );
  }
  const credential = await createAdministratorLoginCredential(
    loginBody.clientActionId,
    env.SESSION_SIGNING_KEY,
  );
  if (credential === null) {
    return apiError(503, "Authentication unavailable");
  }
  const result = await room.createAdministratorSession({
    clientActionId: loginBody.clientActionId,
    credentialVerifier: credential.verifier,
    privacyKey: requestPrivacyKey,
  });
  if (result.status !== "OK") {
    return mutationResponse(result);
  }
  const remainingMaxAge =
    result.expiresAt === null
      ? 0
      : Math.floor((result.expiresAt - Date.now()) / 1_000);
  if (remainingMaxAge < 1) {
    return apiError(409, "Authentication unavailable");
  }
  return jsonResponse(
    { status: "ok", role: "ADMIN", roomRevision: result.roomRevision },
    200,
    {
      "Set-Cookie": serializeSecureCookie(
        ADMIN_COOKIE_NAME,
        credential.credential,
        Math.min(ADMIN_SESSION_MAX_AGE_SECONDS, remainingMaxAge),
      ),
    },
  );
}

async function adminLogout(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId"]) ||
    typeof parsed.value.clientActionId !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const { adminVerifier } = await requestVerifiers(request, env);
  if (adminVerifier === null) {
    return apiError(401, "Authentication required", {
      "Set-Cookie": serializeExpiredCookie(ADMIN_COOKIE_NAME),
    });
  }
  const result = await roomStub(env).logoutAdministrator({
    clientActionId: parsed.value.clientActionId,
    adminVerifier,
  });
  const response = mutationResponse(result);
  const headers = new Headers(response.headers);
  headers.set("Set-Cookie", serializeExpiredCookie(ADMIN_COOKIE_NAME));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function exchangeInvitationToken(
  env: Env,
  token: string,
): Promise<string | null> {
  const valid =
    token.length <= 512 &&
    env.INVITE_TOKEN.length >= 32 &&
    (await safelyEqualSecret(token, env.INVITE_TOKEN));
  if (!valid) {
    return null;
  }
  const credential = await createSignedCredential(
    "INVITATION",
    env.SESSION_SIGNING_KEY,
  );
  if (credential === null) {
    return null;
  }
  const result = await roomStub(env).createInvitationSession({
    clientActionId: crypto.randomUUID(),
    credentialVerifier: credential.verifier,
  });
  if (result.status !== "OK") {
    return null;
  }
  return serializeSecureCookie(
    INVITATION_COOKIE_NAME,
    credential.credential,
    INVITATION_SESSION_MAX_AGE_SECONDS,
  );
}

async function exchangeInvitation(
  request: Request,
  env: Env,
): Promise<Response> {
  if (request.method !== "POST") return apiError(405, "Method not allowed");
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) return parsed;
  if (
    !isExactObject(parsed.value, ["token"]) ||
    typeof parsed.value.token !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const cookie = await exchangeInvitationToken(env, parsed.value.token);
  return jsonResponse(
    { available: cookie !== null },
    200,
    cookie === null ? undefined : { "Set-Cookie": cookie },
  );
}

function legacyInvitation(
  request: Request,
  _env: Env,
  _encodedToken: string,
): Response {
  if (request.method !== "GET") return apiError(405, "Method not allowed");
  const headers = new Headers({
    "Cache-Control": "no-store",
    Location: "/join?state=unavailable",
    "Referrer-Policy": "no-referrer",
  });

  return new Response(null, { status: 303, headers });
}

async function cleanJoin(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") {
    return apiError(405, "Method not allowed");
  }
  const search = new URL(request.url).search;
  if (search !== "" && search !== "?state=unavailable") {
    return apiError(404, "Invitation unavailable");
  }
  return secureAssetResponse(await fetchApplicationShell(request, env));
}

function fetchApplicationShell(request: Request, env: Env): Promise<Response> {
  const shellUrl = new URL("/", request.url);
  return env.ASSETS.fetch(new Request(shellUrl, request));
}

async function sessionApi(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") {
    return apiError(405, "Method not allowed");
  }
  const summary = await roomStub(env).getSessionSummary(
    await requestVerifiers(request, env),
  );
  return jsonResponse(summary);
}

async function submitAdmission(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId", "username"]) ||
    typeof parsed.value.clientActionId !== "string" ||
    parsed.value.clientActionId.length < 1 ||
    parsed.value.clientActionId.length > 128 ||
    typeof parsed.value.username !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const verifiers = await requestVerifiers(request, env);
  const [requestPrivacyKey, newCredential] = await Promise.all([
    privacyKey(request, env),
    createAdmissionCredential(
      parsed.value.clientActionId,
      verifiers.invitationVerifier,
      env.SESSION_SIGNING_KEY,
    ),
  ]);
  if (requestPrivacyKey === null || newCredential === null) {
    return apiError(503, "Admission unavailable");
  }
  const result = await roomStub(env).submitAdmission({
    clientActionId: parsed.value.clientActionId,
    username: parsed.value.username,
    privacyKey: requestPrivacyKey,
    invitationVerifier: verifiers.invitationVerifier,
    guestVerifier: verifiers.guestVerifier,
    newGuestVerifier: newCredential.verifier,
  });
  if (result.status !== "OK") {
    return mutationResponse(result);
  }
  const headers: Record<string, string> = {};
  if (
    result.sessionDisposition === "NEW_PENDING" ||
    result.sessionDisposition === "RECOVERED_PENDING" ||
    result.sessionDisposition === "RECOVERED_GUEST" ||
    result.sessionDisposition === "RECOVERED_DENIED"
  ) {
    headers["Set-Cookie"] = serializeSecureCookie(
      GUEST_COOKIE_NAME,
      newCredential.credential,
      GUEST_SESSION_MAX_AGE_SECONDS,
    );
  }
  return jsonResponse(
    {
      status:
        result.sessionDisposition === "EXISTING_GUEST" ||
        result.sessionDisposition === "RECOVERED_GUEST"
          ? "APPROVED"
          : result.sessionDisposition === "RECOVERED_DENIED"
            ? "DENIED"
            : "PENDING",
      roomRevision: result.roomRevision,
      pendingAdmissionId: result.pendingAdmissionId,
      participantId: result.participantId,
    },
    result.sessionDisposition === "NEW_PENDING" ? 202 : 200,
    headers,
  );
}

async function adminAdmissionAction(
  request: Request,
  env: Env,
  pendingAdmissionId: string,
  action: "accept" | "deny",
): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId"]) ||
    typeof parsed.value.clientActionId !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const { adminVerifier } = await requestVerifiers(request, env);
  if (adminVerifier === null) {
    return apiError(401, "Authentication required");
  }
  const input = {
    clientActionId: parsed.value.clientActionId,
    adminVerifier,
    pendingAdmissionId,
  };
  const result =
    action === "accept"
      ? await roomStub(env).acceptAdmission(input)
      : await roomStub(env).denyAdmission(input);
  return mutationResponse(result);
}

async function removeParticipant(
  request: Request,
  env: Env,
  participantId: string,
): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId"]) ||
    typeof parsed.value.clientActionId !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const { adminVerifier } = await requestVerifiers(request, env);
  if (adminVerifier === null) {
    return apiError(401, "Authentication required");
  }
  return mutationResponse(
    await roomStub(env).removeApprovedGuest({
      clientActionId: parsed.value.clientActionId,
      adminVerifier,
      participantId,
    }),
  );
}

async function editUsername(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId", "username"]) ||
    typeof parsed.value.clientActionId !== "string" ||
    typeof parsed.value.username !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const verifiers = await requestVerifiers(request, env);
  return mutationResponse(
    await roomStub(env).editOwnUsername({
      clientActionId: parsed.value.clientActionId,
      adminVerifier: verifiers.adminVerifier,
      guestVerifier: verifiers.guestVerifier,
      username: parsed.value.username,
    }),
  );
}

async function setLobbyRole(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId", "lobbyRole"]) ||
    typeof parsed.value.clientActionId !== "string" ||
    !(
      parsed.value.lobbyRole === "PLAYING" ||
      parsed.value.lobbyRole === "SPECTATING"
    )
  ) {
    return apiError(400, "Invalid request");
  }
  const verifiers = await requestVerifiers(request, env);
  return mutationResponse(
    await roomStub(env).setOwnLobbyRole({
      clientActionId: parsed.value.clientActionId,
      adminVerifier: verifiers.adminVerifier,
      guestVerifier: verifiers.guestVerifier,
      lobbyRole: parsed.value.lobbyRole,
    }),
  );
}

async function setReady(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId", "ready"]) ||
    typeof parsed.value.clientActionId !== "string" ||
    typeof parsed.value.ready !== "boolean"
  ) {
    return apiError(400, "Invalid request");
  }
  const verifiers = await requestVerifiers(request, env);
  return mutationResponse(
    await roomStub(env).setOwnReady({
      clientActionId: parsed.value.clientActionId,
      adminVerifier: verifiers.adminVerifier,
      guestVerifier: verifiers.guestVerifier,
      ready: parsed.value.ready,
    }),
  );
}

async function startGame(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return apiError(405, "Method not allowed");
  }
  const parsed = await requireJsonMutation(request);
  if (parsed instanceof Response) {
    return parsed;
  }
  if (
    !isExactObject(parsed.value, ["clientActionId"]) ||
    typeof parsed.value.clientActionId !== "string"
  ) {
    return apiError(400, "Invalid request");
  }
  const { adminVerifier } = await requestVerifiers(request, env);
  if (adminVerifier === null) {
    return apiError(401, "Authentication required");
  }
  return mutationResponse(
    await roomStub(env).startGameAsAdministrator({
      clientActionId: parsed.value.clientActionId,
      adminVerifier,
    }),
  );
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/public")
        return await publicEndpoint(request, env);
      if (url.pathname === "/api/health") {
        return healthResponse(request);
      }
      if (url.pathname === "/api/ws") {
        return await webSocketResponse(request, env);
      }
      if (url.pathname === "/api/admin/login") {
        return await adminLogin(request, env);
      }
      if (url.pathname === "/api/admin/logout") {
        return await adminLogout(request, env);
      }
      if (url.pathname === "/api/admin/overview") {
        if (request.method !== "GET") return apiError(405, "GET required");
        const session = await roomStub(env).getSessionSummary(
          await requestVerifiers(request, env),
        );
        if (session.category !== "ADMIN")
          return apiError(403, "Administrator required");
        return jsonResponse(
          await env.PUBLIC_LOBBY.getByName("public-v1").overview(),
        );
      }
      if (url.pathname === "/api/session") {
        return await sessionApi(request, env);
      }
      if (url.pathname === "/api/invitations/exchange")
        return await exchangeInvitation(request, env);
      if (url.pathname === "/api/admissions") {
        return await submitAdmission(request, env);
      }
      if (url.pathname === "/api/participants/me/username") {
        return await editUsername(request, env);
      }
      if (url.pathname === "/api/participants/me/lobby-role") {
        return await setLobbyRole(request, env);
      }
      if (url.pathname === "/api/participants/me/ready") {
        return await setReady(request, env);
      }
      if (url.pathname === "/api/admin/start-game") {
        return await startGame(request, env);
      }

      const admissionAction =
        /^\/api\/admin\/admissions\/([^/]+)\/(accept|deny)$/u.exec(
          url.pathname,
        );
      if (admissionAction !== null) {
        const pendingAdmissionId = decodeOpaqueRouteSegment(
          admissionAction[1] ?? "",
        );
        if (pendingAdmissionId === null) {
          return apiError(404, "Resource not found");
        }
        return await adminAdmissionAction(
          request,
          env,
          pendingAdmissionId,
          admissionAction[2] === "accept" ? "accept" : "deny",
        );
      }
      const participantRemoval =
        /^\/api\/admin\/participants\/([^/]+)\/remove$/u.exec(url.pathname);
      if (participantRemoval !== null) {
        const participantId = decodeOpaqueRouteSegment(
          participantRemoval[1] ?? "",
        );
        if (participantId === null) {
          return apiError(404, "Resource not found");
        }
        return await removeParticipant(request, env, participantId);
      }
      const invitation = /^\/join\/([^/]+)$/u.exec(url.pathname);
      if (invitation !== null) {
        return legacyInvitation(request, env, invitation[1] ?? "");
      }
      if (url.pathname === "/join") {
        return await cleanJoin(request, env);
      }
      return apiError(404, "API route not found");
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "unhandled_api_error",
          method: request.method,
          route: url.pathname.startsWith("/join") ? "join" : "api",
          errorType: error instanceof Error ? error.name : typeof error,
        }),
      );
      return apiError(500, "Internal server error");
    }
  },
} satisfies ExportedHandler<Env>;
