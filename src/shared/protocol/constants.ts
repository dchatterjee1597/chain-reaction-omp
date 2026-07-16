export const PROTOCOL_VERSION = "chain-reaction.v1" as const;
export const PROTOCOL_BOARD_COLUMNS = 11;
export const PROTOCOL_BOARD_ROWS = 6;

export const MAX_INBOUND_MESSAGE_BYTES = 16 * 1024;
export const HEARTBEAT_INTERVAL_MS = 20_000;
export const HEARTBEAT_STALE_THRESHOLD_MS = 65_000;
export const INITIAL_HEARTBEAT_GRACE_MS = 30_000;
export const MESSAGE_RATE_WINDOW_MS = 10_000;
export const MAX_MESSAGES_PER_WINDOW = 64;
export const MAX_PROTOCOL_VIOLATIONS = 3;

export const DUPLICATE_SESSION_MESSAGE =
  "This game session is already open in another tab.";

export const WEB_SOCKET_CLOSE_CODES = Object.freeze({
  NORMAL_CLIENT_SHUTDOWN: 4000,
  UNAUTHENTICATED_SESSION: 4001,
  DUPLICATE_ACTIVE_CONTROLLER: 4002,
  PROTOCOL_MISMATCH: 4003,
  PROTOCOL_VIOLATION: 4004,
  REVOKED_PARTICIPANT: 4005,
  STALE_CONNECTION: 4006,
  TECHNICAL_UNAVAILABLE: 4011,
} as const);

export const WEB_SOCKET_CLOSE_REASONS = Object.freeze({
  NORMAL_CLIENT_SHUTDOWN: "Client closed",
  UNAUTHENTICATED_SESSION: "Session unavailable",
  DUPLICATE_ACTIVE_CONTROLLER: "Duplicate session",
  PROTOCOL_MISMATCH: "Protocol update required",
  PROTOCOL_VIOLATION: "Protocol error",
  REVOKED_PARTICIPANT: "Session invalidated",
  STALE_CONNECTION: "Connection stale",
  TECHNICAL_UNAVAILABLE: "Service unavailable",
} as const);
