import { PROTOCOL_VERSION, type ProtocolVersion } from "../../shared/protocol";

export const CONNECTION_ATTACHMENT_VERSION = 1 as const;

export type ConnectionCategory =
  "ADMIN" | "GUEST" | "PENDING_ADMISSION" | "INVITATION_ACCESS";

export type ConnectionAttachment = Readonly<{
  attachmentVersion: typeof CONNECTION_ATTACHMENT_VERSION;
  protocolVersion: ProtocolVersion;
  connectionId: string;
  sessionId: string;
  category: ConnectionCategory;
  participantId: string | null;
  pendingAdmissionId: string | null;
  acceptedAt: number;
  lastHeartbeatAt: number | null;
  controlling: boolean;
  connectionEpoch: string;
  protocolViolationCount: number;
  messageWindowStartedAt: number;
  messageCount: number;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOpaqueId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 128;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function nullableId(value: unknown): value is string | null {
  return value === null || isOpaqueId(value);
}

export function parseConnectionAttachment(
  value: unknown,
): ConnectionAttachment | null {
  if (!isRecord(value)) {
    return null;
  }
  const keys = [
    "attachmentVersion",
    "protocolVersion",
    "connectionId",
    "sessionId",
    "category",
    "participantId",
    "pendingAdmissionId",
    "acceptedAt",
    "lastHeartbeatAt",
    "controlling",
    "connectionEpoch",
    "protocolViolationCount",
    "messageWindowStartedAt",
    "messageCount",
  ] as const;
  if (
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key)) ||
    value.attachmentVersion !== CONNECTION_ATTACHMENT_VERSION ||
    value.protocolVersion !== PROTOCOL_VERSION ||
    !isOpaqueId(value.connectionId) ||
    !isOpaqueId(value.sessionId) ||
    !(
      value.category === "ADMIN" ||
      value.category === "GUEST" ||
      value.category === "PENDING_ADMISSION" ||
      value.category === "INVITATION_ACCESS"
    ) ||
    !nullableId(value.participantId) ||
    !nullableId(value.pendingAdmissionId) ||
    !isTimestamp(value.acceptedAt) ||
    !(value.lastHeartbeatAt === null || isTimestamp(value.lastHeartbeatAt)) ||
    typeof value.controlling !== "boolean" ||
    !isOpaqueId(value.connectionEpoch) ||
    typeof value.protocolViolationCount !== "number" ||
    !Number.isSafeInteger(value.protocolViolationCount) ||
    value.protocolViolationCount < 0 ||
    value.protocolViolationCount > 1_000 ||
    !isTimestamp(value.messageWindowStartedAt) ||
    typeof value.messageCount !== "number" ||
    !Number.isSafeInteger(value.messageCount) ||
    value.messageCount < 0 ||
    value.messageCount > 100_000
  ) {
    return null;
  }
  if (
    ((value.category === "ADMIN" || value.category === "GUEST") &&
      (value.participantId === null || value.pendingAdmissionId !== null)) ||
    (value.category === "PENDING_ADMISSION" &&
      (value.participantId !== null || value.pendingAdmissionId === null)) ||
    (value.category === "INVITATION_ACCESS" &&
      (value.participantId !== null || value.pendingAdmissionId !== null)) ||
    ((value.category === "PENDING_ADMISSION" ||
      value.category === "INVITATION_ACCESS") &&
      value.controlling)
  ) {
    return null;
  }
  return {
    attachmentVersion: CONNECTION_ATTACHMENT_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    connectionId: value.connectionId,
    sessionId: value.sessionId,
    category: value.category,
    participantId: value.participantId,
    pendingAdmissionId: value.pendingAdmissionId,
    acceptedAt: value.acceptedAt,
    lastHeartbeatAt: value.lastHeartbeatAt,
    controlling: value.controlling,
    connectionEpoch: value.connectionEpoch,
    protocolViolationCount: value.protocolViolationCount,
    messageWindowStartedAt: value.messageWindowStartedAt,
    messageCount: value.messageCount,
  };
}

export function getConnectionStaleAt(
  attachment: ConnectionAttachment,
  initialGraceMs: number,
  staleThresholdMs: number,
): number {
  return attachment.lastHeartbeatAt === null
    ? attachment.acceptedAt + initialGraceMs
    : attachment.lastHeartbeatAt + staleThresholdMs;
}

export function connectionTags(
  attachment: Pick<
    ConnectionAttachment,
    "sessionId" | "participantId" | "category"
  >,
): string[] {
  const tags = [
    `session:${attachment.sessionId}`,
    `category:${attachment.category}`,
  ];
  if (attachment.participantId !== null) {
    tags.push(`participant:${attachment.participantId}`);
  }
  return tags;
}
