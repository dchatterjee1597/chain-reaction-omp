import type {
  AdminLoginAction,
  AdmissionResult,
  CommandResult,
  LobbyRoleAction,
  LogicalAction,
  ReadyAction,
  SessionSummary,
  UsernameAction,
} from "./types";
import {
  parseAdminLoginResult,
  parseAdmissionResult,
  parseCommandResult,
  parseSessionSummary,
} from "./validation";

const MAX_RESPONSE_BYTES = 256 * 1024;

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(status: number, retryAfterSeconds: number | null = null) {
    super("The request could not be completed.");
    this.name = "ApiError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfter(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds >= 1
    ? Math.min(seconds, 86_400)
    : null;
}

async function readJson(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    throw new ApiError(502);
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new ApiError(502);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(502);
  }
}

async function requestJson<T>(
  path: string,
  options: Readonly<{
    method?: "GET" | "POST";
    body?: unknown;
    signal?: AbortSignal | undefined;
    parse: (value: unknown) => T | null;
  }>,
): Promise<T> {
  const init: RequestInit = {
    method: options.method ?? "GET",
    credentials: "same-origin",
  };
  if (options.body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  if (options.signal !== undefined) {
    init.signal = options.signal;
  }
  const response = await fetch(path, init);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      parseRetryAfter(response.headers.get("Retry-After")),
    );
  }
  const parsed = options.parse(await readJson(response));
  if (parsed === null) {
    throw new ApiError(502);
  }
  return parsed;
}

export function createClientActionId(): string {
  return crypto.randomUUID();
}

export function getSession(signal?: AbortSignal): Promise<SessionSummary> {
  return requestJson("/api/session", { signal, parse: parseSessionSummary });
}

export function loginAdministrator(
  action: AdminLoginAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson("/api/admin/login", {
    method: "POST",
    body: action,
    signal,
    parse: parseAdminLoginResult,
  });
}

export function logoutAdministrator(
  action: LogicalAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson("/api/admin/logout", {
    method: "POST",
    body: action,
    signal,
    parse: parseCommandResult,
  });
}

export function submitAdmission(
  action: UsernameAction,
  signal?: AbortSignal,
): Promise<AdmissionResult> {
  return requestJson("/api/admissions", {
    method: "POST",
    body: action,
    signal,
    parse: parseAdmissionResult,
  });
}

export function editUsername(
  action: UsernameAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson("/api/participants/me/username", {
    method: "POST",
    body: action,
    signal,
    parse: parseCommandResult,
  });
}

export function setLobbyRole(
  action: LobbyRoleAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson("/api/participants/me/lobby-role", {
    method: "POST",
    body: action,
    signal,
    parse: parseCommandResult,
  });
}

export function setReady(
  action: ReadyAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson("/api/participants/me/ready", {
    method: "POST",
    body: action,
    signal,
    parse: parseCommandResult,
  });
}

export function startGame(
  action: LogicalAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson("/api/admin/start-game", {
    method: "POST",
    body: action,
    signal,
    parse: parseCommandResult,
  });
}

export function acceptAdmission(
  pendingAdmissionId: string,
  action: LogicalAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson(
    `/api/admin/admissions/${encodeURIComponent(pendingAdmissionId)}/accept`,
    { method: "POST", body: action, signal, parse: parseCommandResult },
  );
}

export function denyAdmission(
  pendingAdmissionId: string,
  action: LogicalAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson(
    `/api/admin/admissions/${encodeURIComponent(pendingAdmissionId)}/deny`,
    { method: "POST", body: action, signal, parse: parseCommandResult },
  );
}

export function removeParticipant(
  participantId: string,
  action: LogicalAction,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return requestJson(
    `/api/admin/participants/${encodeURIComponent(participantId)}/remove`,
    { method: "POST", body: action, signal, parse: parseCommandResult },
  );
}
