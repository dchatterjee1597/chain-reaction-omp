# Authentication and admission security boundary

This directory contains Worker-compatible security primitives and the SQL
adapter used by `GameRoom`. The room reducer remains authoritative for roster
and admission transitions; the adapter atomically commits those transitions
with session promotion, denial, or revocation.

## Administrator credential record

The local generator creates a random 32-byte administrator credential and
displays it as 43-character unpadded base64url. That `ADMIN_PASSPHRASE` is
user-held material: the owner saves it in a password manager and never puts it
in `.dev.vars`, a Wrangler secret, source control, logs, or application
storage.

The Worker receives only this version-one SHA-256 digest record through the
existing `ADMIN_PASSWORD_HASH` environment name:

`sha256-token$1$<32-byte-digest-base64url>`

Login accepts only the exact canonical 43-character generated format, hashes
it with Workers Web Crypto SHA-256, and compares the fixed-size digest using
Cloudflare's `crypto.subtle.timingSafeEqual`. Arbitrary short or memorable
passwords are not accepted by this scheme.

## Browser credentials and cookies

Opaque credentials contain a 32-byte pseudorandom secret and an
HMAC-SHA-256 signature:

`v1.<admin|guest|invitation>.<secret-base64url>.<signature-base64url>`

The HMAC key is the base64url-encoded `SESSION_SIGNING_KEY`. Invitation
exchange secrets remain independently random. Credential-bearing mutations
derive their 32-byte secret with HMAC-SHA-256 so a lost response can be
recovered without storing the raw cookie:

- administrator login:
  `chain-reaction:v1:admin-login-session:<clientActionId>`;
- admission submission:
  `chain-reaction:v2:admission-session:<invitationVerifier>:<clientActionId>`.

These distinct contexts prevent a client action ID from producing the same
secret across credential classes. The action ID itself is never used as a
credential. SQL stores only the existing keyed lookup verifier, never the raw
secret or signed cookie. A replay resolves that verifier to the original
active, pending, approved, or denied session before any mutation or rate-limit
charge. Expired or revoked replay records fail closed instead of creating a
replacement identity. Reissued administrator cookies are limited to the
original persisted session expiry.

Administrator, guest, and invitation cookies use `__Host-` names, `Secure`,
`HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, and maximum lifetimes of
12 hours, 30 days, and 15 minutes respectively.

## Persisted rate limits

- Administrator login: five failed attempts per privacy key in 15 minutes;
  the fifth failure starts a 15-minute block. Each failed verification counts, including retries.
- Admission submission: six attempts per privacy key in 10 minutes; the next
  attempt blocks submissions for 10 minutes.
- Denial resubmission: one minute for the denied browser credential. A generic
  denied record may remain for up to 10 minutes for same-browser status.

When network information is available, the Worker converts it to an
HMAC-derived, non-reversible privacy key before sending it to the Durable
Object. Full addresses are never persisted or logged.

Session retention is bounded by relationship-safe classes rather than a
global row limit. Expired unreferenced records are removed first. Active
invitation access is capped at 256 records and drops only its oldest entries;
active administrator sessions are capped at eight and preserve the newly
created session and stable administrator participant. Up to 256 of the newest
revoked or denied records are retained. An unexpired active guest session for
an approved participant and an active pending session referenced by the room
are never trimmed. The authoritative pending-admission queue is capped at 32,
while the approved roster remains capped at eight including the administrator.
Rate-limit rows remain independently capped at 256. Expiry cleanup uses the
room's existing one-alarm scheduler and preserves pending references until the
corresponding authoritative deadline removes them.
