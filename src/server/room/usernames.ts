const BIDIRECTIONAL_CONTROL_CHARACTERS =
  /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const NON_VISIBLE_OR_CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;

export type NormalizedUsername = Readonly<{
  username: string;
  usernameKey: string;
}>;

export function normalizeUsername(value: string): NormalizedUsername | null {
  const username = value.trim().normalize("NFKC");
  if (
    username.length === 0 ||
    Array.from(username).length > 20 ||
    NON_VISIBLE_OR_CONTROL_CHARACTERS.test(username) ||
    BIDIRECTIONAL_CONTROL_CHARACTERS.test(username)
  ) {
    return null;
  }
  return {
    username,
    usernameKey: username.toLocaleLowerCase("en-US"),
  };
}
