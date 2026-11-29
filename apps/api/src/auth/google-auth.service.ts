import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomBytes, createHash } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

export type GoogleProfile = {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
};

/** Which step of `resolveProfile` failed — logged alongside a safe `reason`, never the raw error. */
export type GoogleOAuthStage = "token_exchange" | "id_token_verification";

/**
 * Explicit allowlist of safe reason codes for a failed OAuth step: the
 * OAuth 2.0 token-endpoint `error` values we actually expect from Google
 * (https://www.rfc-editor.org/rfc/rfc6749#section-5.2), the DNS/network
 * `code`s seen on this VPS, our own `invalid_token` for an ID token that
 * fails local verification, the `certificate_fetch_*`/`invalid_token_*`/
 * `token_expired` codes below (RAD-002 follow-up — see `reasonFromError`),
 * and `unknown`. Never log the underlying error message — it may contain
 * request/response details.
 */
export const GOOGLE_OAUTH_REASON_CODES = [
  "invalid_client",
  "invalid_grant",
  "invalid_request",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_token",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "ECONNRESET",
  // Specific to `getFederatedSignonCertsAsync` (Google's signing-certs
  // fetch inside `verifyIdToken`) failing — distinguished from the
  // generic network codes above because the request *reached* a server
  // and got a response, it just wasn't a usable one.
  "certificate_fetch_forbidden",
  "certificate_fetch_timeout",
  "certificate_fetch_failed",
  // Specific to `verifySignedJwtWithCertsAsync` rejecting an otherwise
  // successfully-fetched token: a real cryptographic/claims failure, not
  // a network problem.
  "invalid_token_signature",
  "invalid_token_audience",
  "invalid_token_issuer",
  "token_expired",
  "unknown",
] as const;
export type GoogleOAuthReason = (typeof GOOGLE_OAUTH_REASON_CODES)[number];

function isSafeReason(value: unknown): value is GoogleOAuthReason {
  return (
    typeof value === "string" &&
    (GOOGLE_OAUTH_REASON_CODES as readonly string[]).includes(value)
  );
}

/**
 * `getFederatedSignonCertsAsync` (google-auth-library ^11.3.3,
 * `build/src/auth/oauth2client.js`) mutates the *same* thrown error's
 * `.message` to prepend this exact prefix before rethrowing it — so this
 * is real, version-pinned evidence that the certs HTTP fetch itself
 * failed, not a signature/claims problem further down in
 * `verifySignedJwtWithCertsAsync`. If a future library upgrade changes
 * this wording, these three reasons silently stop matching and fall back
 * to the generic network-`code` check below, then `unknown` — never to a
 * wrong, more specific code.
 */
const CERT_FETCH_ERROR_PREFIX = "Failed to retrieve verification certificates";

/**
 * Exact message prefixes `verifySignedJwtWithCertsAsync` throws (same
 * file/version as above) once certs were fetched successfully — a real
 * cryptographic or claims failure, never a network one. Matched by prefix
 * only (the full message also embeds the token/payload, which must never
 * be logged — see `GoogleOAuthStageError`'s docstring).
 */
const JWT_CLAIM_ERROR_REASON: ReadonlyArray<
  [prefix: string, reason: GoogleOAuthReason]
> = [
  ["Invalid token signature:", "invalid_token_signature"],
  ["Invalid issuer,", "invalid_token_issuer"],
  ["Wrong recipient, payload audience", "invalid_token_audience"],
  ["Token used too early,", "token_expired"],
  ["Token used too late,", "token_expired"],
  ["Expiration time too far in future:", "token_expired"],
];

/**
 * Duck-typed in place of `instanceof GaxiosError`: `gaxios` is only a
 * transitive dependency of `google-auth-library`, not one of ours, so we
 * don't import its class directly. Both the token-exchange and the
 * certs-fetch HTTP calls throw this shape on a network failure or a
 * non-2xx response. `status`/`response.status` is the HTTP status gaxios
 * recorded for the response it actually got back (see GaxiosError in
 * `gaxios/build/cjs/src/common.js`) — present only when a response came
 * back at all, which is what separates `certificate_fetch_forbidden`
 * (got a 403) from `certificate_fetch_timeout`/`_failed` (never got one).
 */
function reasonFromError(err: unknown): GoogleOAuthReason {
  if (typeof err !== "object" || err === null) return "unknown";
  const data = (err as { response?: { data?: unknown } }).response?.data;
  const oauthError =
    data && typeof data === "object"
      ? (data as { error?: unknown }).error
      : undefined;
  if (isSafeReason(oauthError)) return oauthError;

  const message = (err as { message?: unknown }).message;
  if (typeof message === "string") {
    if (message.startsWith(CERT_FETCH_ERROR_PREFIX)) {
      const status =
        (err as { status?: unknown }).status ??
        (err as { response?: { status?: unknown } }).response?.status;
      if (status === 403) return "certificate_fetch_forbidden";
      const code = (err as { code?: unknown }).code;
      if (code === "ETIMEDOUT" || code === "TimeoutError") {
        return "certificate_fetch_timeout";
      }
      return "certificate_fetch_failed";
    }
    const claim = JWT_CLAIM_ERROR_REASON.find(([prefix]) =>
      message.startsWith(prefix),
    );
    if (claim) return claim[1];
  }

  const code = (err as { code?: unknown }).code;
  if (isSafeReason(code)) return code;
  return "unknown";
}

/** Thrown by `resolveProfile` so the caller can log a stage + safe reason without the raw error. */
export class GoogleOAuthStageError extends Error {
  constructor(
    readonly stage: GoogleOAuthStage,
    readonly reason: GoogleOAuthReason,
    cause?: unknown,
  ) {
    super(`Google OAuth ${stage} failed: ${reason}`);
    this.cause = cause;
  }
}

function base64url(buffer: Buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Standard OAuth 2.0 authorization-code + PKCE flow, using Google's own
 * `google-auth-library` for the code exchange and (critically) server-side
 * ID-token verification — never trusts a client-asserted email/subject id.
 * `state` and the PKCE `code_verifier` are generated here and round-tripped
 * through a short-lived httpOnly cookie (`GOOGLE_OAUTH_COOKIE`), not query
 * params, so neither can be read or replayed by a third party.
 *
 * Disabled (both methods throw) when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`
 * aren't configured, so the rest of the API boots and runs fine without
 * real Google credentials — see `AuthController`'s `configured` check.
 *
 * `client()` memoizes one `OAuth2Client` for this service's lifetime
 * (NestJS instantiates `GoogleAuthService` as a singleton, so this is one
 * instance per process, not per request) instead of building a fresh one
 * on every call — RAD-002 follow-up. This is safe to share across
 * concurrent requests precisely because every call already threads its
 * own request-specific data through as *arguments*, never through
 * instance state this class sets:
 *  - `state`/the PKCE `code_verifier` are generated fresh per call in
 *    `buildAuthorizationRequest` and round-tripped through the caller's
 *    own cookie (see `auth.controller.ts`) — never stored on the client.
 *  - `getToken({ code, codeVerifier })` and `verifyIdToken({ idToken,
 *    audience })` both take the request's code/token/audience as
 *    arguments; neither this service nor `resolveProfile` ever calls
 *    `client.setCredentials(...)`, so `OAuth2Client.credentials` (the one
 *    piece of real auth state the library *would* let a caller stash on
 *    the instance) simply stays empty for the lifetime of this process —
 *    nothing to leak between requests.
 * The only state actually shared is the library's own signing-certs
 * cache (`certificateCache`/`certificateExpiry`/`certificateCacheFormat`,
 * all private to `OAuth2Client`): public Google signing keys, not a
 * secret, and the library — not this code — decides when that cache is
 * stale from Google's own `Cache-Control: max-age` on the certs response
 * (see `getFederatedSignonCertsAsync` in google-auth-library's
 * `oauth2client.js`) and fetches a fresh copy once it expires. Signature,
 * issuer, audience, and expiry validation (`verifySignedJwtWithCertsAsync`)
 * are untouched by this change and still run on every call; a cert-fetch
 * failure still throws and still fails the sign-in closed, same as
 * before. This does NOT address a persistent HTTP 403 fetching those
 * certs (RAD-002's open network-restriction question) — it only avoids
 * re-fetching certs on every request once they're already cached and not
 * yet expired; the first fetch in any given cache window still goes over
 * the network and still fails if that network path is blocked.
 */
@Injectable()
export class GoogleAuthService {
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private readonly redirectUri?: string;
  private oauthClient?: OAuth2Client;

  constructor(private readonly config: ConfigService) {
    this.clientId = this.config.get<string>("GOOGLE_CLIENT_ID") || undefined;
    this.clientSecret =
      this.config.get<string>("GOOGLE_CLIENT_SECRET") || undefined;
    this.redirectUri =
      this.config.get<string>("GOOGLE_CALLBACK_URL") || undefined;
  }

  get configured() {
    return Boolean(this.clientId && this.clientSecret && this.redirectUri);
  }

  private client() {
    if (!this.configured) {
      throw new Error("Google OAuth is not configured");
    }
    if (!this.oauthClient) {
      this.oauthClient = new OAuth2Client({
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        redirectUri: this.redirectUri,
      });
    }
    return this.oauthClient;
  }

  /** `state`/`codeVerifier` to store in the round-trip cookie, plus the URL to redirect the browser to. */
  buildAuthorizationRequest() {
    const state = base64url(randomBytes(24));
    const codeVerifier = base64url(randomBytes(32));
    const codeChallenge = base64url(
      createHash("sha256").update(codeVerifier).digest(),
    );
    const url = this.client().generateAuthUrl({
      access_type: "online",
      scope: ["openid", "email", "profile"],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256" as never,
    });
    return { url, state, codeVerifier };
  }

  /** Exchanges the authorization code and verifies the returned ID token server-side. */
  async resolveProfile(
    code: string,
    codeVerifier: string,
  ): Promise<GoogleProfile> {
    const client = this.client();
    let tokens: import("google-auth-library").Credentials;
    try {
      const result = await client.getToken({ code, codeVerifier } as never);
      tokens = result.tokens;
    } catch (err) {
      throw new GoogleOAuthStageError(
        "token_exchange",
        reasonFromError(err),
        err,
      );
    }
    if (!tokens.id_token) {
      throw new GoogleOAuthStageError("token_exchange", "unknown");
    }

    try {
      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: this.clientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email) {
        throw new GoogleOAuthStageError(
          "id_token_verification",
          "invalid_token",
        );
      }
      return {
        googleId: payload.sub,
        email: payload.email,
        emailVerified: Boolean(payload.email_verified),
        name: payload.name ?? payload.email,
      };
    } catch (err) {
      if (err instanceof GoogleOAuthStageError) throw err;
      // Anything that reaches here (and wasn't the explicit missing-claims
      // check above) could be a certs-fetch network failure just as easily
      // as a token-validation failure — `verifyIdToken` doesn't distinguish
      // them in its thrown shape, so don't guess "invalid_token" for it.
      throw new GoogleOAuthStageError(
        "id_token_verification",
        reasonFromError(err),
        err,
      );
    }
  }
}
