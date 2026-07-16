export type GeneratedSecretValues = Readonly<{
  ADMIN_PASSPHRASE: string;
  ADMIN_PASSWORD_HASH: string;
  SESSION_SIGNING_KEY: string;
  INVITE_TOKEN: string;
}>;

export type SecretGenerationOptions = Readonly<{
  administratorPassphraseBytes?: Uint8Array;
  sessionSigningKeyBytes?: Uint8Array;
  inviteTokenBytes?: Uint8Array;
}>;

export function generateSecretValues(
  options?: SecretGenerationOptions,
): Promise<GeneratedSecretValues>;

export function formatSecretOutput(values: GeneratedSecretValues): string;
