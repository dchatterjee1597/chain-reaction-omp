export type SecuritySessionKind = "ADMIN" | "GUEST" | "INVITATION" | "PENDING";
export type SecuritySessionStatus = "ACTIVE" | "DENIED" | "REVOKED";

export type SecuritySession = Readonly<{
  sessionId: string;
  kind: SecuritySessionKind;
  credentialVerifier: string;
  participantId: string | null;
  pendingAdmissionId: string | null;
  status: SecuritySessionStatus;
  createdAt: number;
  expiresAt: number;
  revokedAt: number | null;
  deniedUntil: number | null;
}>;

export type RateLimitScope =
  "ADMIN_LOGIN" | "ADMISSION_SUBMISSION" | "DENIAL_COOLDOWN";

export type RateLimitRecord = Readonly<{
  scope: RateLimitScope;
  privacyKey: string;
  windowStartedAt: number;
  attemptCount: number;
  blockedUntil: number | null;
  expiresAt: number;
}>;

export type RateLimitDecision = Readonly<{
  allowed: boolean;
  retryAfterSeconds: number;
}>;
