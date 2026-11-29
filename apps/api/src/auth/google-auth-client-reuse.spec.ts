import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import {
  GoogleAuthService,
  GoogleOAuthStageError,
} from "./google-auth.service";

/**
 * RAD-002 follow-up: `GoogleAuthService.client()` now memoizes one
 * `OAuth2Client` for the service's lifetime instead of building a fresh
 * one per call, so the library's own signing-certs cache is actually
 * reused across requests. These tests cover exactly the risk that reuse
 * introduces — not the OAuth flow itself (see
 * `google-auth-resolve-profile.spec.ts` and `google-sign-in.spec.ts` for
 * that): that sharing one client instance across concurrent requests
 * could leak request-specific data, or that reuse could somehow soften
 * the fail-closed behavior on a bad cert/token. Explicitly out of scope
 * here (not this change's doing, already true of the library before and
 * after): the real cert cache's expiry/rotation logic itself, and a
 * persistent HTTP 403 fetching certs — reuse does not fix that, it only
 * stops re-fetching certs that are already cached and unexpired; see the
 * docstring on `GoogleAuthService`.
 */

function realService() {
  return new GoogleAuthService(
    new ConfigService({
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
      GOOGLE_CALLBACK_URL: "https://api.example.com/auth/google/callback",
    }),
  );
}

test("the same OAuth2Client instance is reused across calls, not rebuilt every time", () => {
  const service = realService();
  const client = (service as unknown as { client: () => unknown }).client;
  const first = client.call(service);
  const second = client.call(service);
  assert.equal(
    first,
    second,
    "client() must return the exact same OAuth2Client so its signing-certs cache carries over",
  );
});

test("buildAuthorizationRequest never reuses state or the PKCE verifier across calls, even from the shared client", () => {
  const service = realService();
  const first = service.buildAuthorizationRequest();
  const second = service.buildAuthorizationRequest();
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.codeVerifier, second.codeVerifier);
});

function serviceWithSharedClient(client: {
  getToken: (...args: unknown[]) => unknown;
  verifyIdToken: (...args: unknown[]) => unknown;
  setCredentials?: (...args: unknown[]) => unknown;
}) {
  const service = realService();
  // Same fake instance returned every time `client()` is called, standing
  // in for the real memoized `OAuth2Client` — the point of these tests is
  // what `resolveProfile` does with one shared instance across requests,
  // which is the exact thing memoization now makes true in production.
  (service as unknown as { client: () => unknown }).client = () => client;
  return service;
}

test("concurrent sign-ins through the same shared client never cross-contaminate each other's profile", async () => {
  const calls: string[] = [];
  const client = {
    getToken: async (options: unknown) => {
      const { code } = options as { code: string };
      calls.push(`getToken:${code}`);
      // Interleave the two concurrent calls deliberately: the second
      // request's getToken resolves before the first's, so a shared
      // instance has every opportunity to mix up which response belongs
      // to which in-flight request if anything were keyed on instance
      // state instead of the call's own arguments/closure.
      if (code === "code-A") await new Promise((r) => setTimeout(r, 10));
      return { tokens: { id_token: `jwt-for-${code}` } };
    },
    verifyIdToken: async (options: unknown) => {
      const { idToken } = options as { idToken: string };
      calls.push(`verifyIdToken:${idToken}`);
      const owner = idToken.replace("jwt-for-code-", "");
      return {
        getPayload: () => ({
          sub: `google-sub-${owner}`,
          email: `${owner.toLowerCase()}@example.com`,
          email_verified: true,
          name: owner,
        }),
      };
    },
  };
  const service = serviceWithSharedClient(client);

  const [profileA, profileB] = await Promise.all([
    service.resolveProfile("code-A", "verifier-A"),
    service.resolveProfile("code-B", "verifier-B"),
  ]);

  assert.deepEqual(profileA, {
    googleId: "google-sub-A",
    email: "a@example.com",
    emailVerified: true,
    name: "A",
  });
  assert.deepEqual(profileB, {
    googleId: "google-sub-B",
    email: "b@example.com",
    emailVerified: true,
    name: "B",
  });
});

test("resolveProfile never persists tokens/credentials on the shared client instance", async () => {
  let setCredentialsCalls = 0;
  const client = {
    getToken: async () => ({ tokens: { id_token: "some.jwt.token" } }),
    verifyIdToken: async () => ({
      getPayload: () => ({
        sub: "google-sub-1",
        email: "person@example.com",
        email_verified: true,
        name: "Person",
      }),
    }),
    setCredentials: () => {
      setCredentialsCalls += 1;
    },
  };
  const service = serviceWithSharedClient(client);

  await service.resolveProfile("auth-code", "verifier");
  await service.resolveProfile("auth-code-2", "verifier-2");

  assert.equal(
    setCredentialsCalls,
    0,
    "resolveProfile must never call setCredentials on the (now shared) client — nothing should persist between requests beyond the library's own public-cert cache",
  );
});

test("a certificate-fetch failure still fails the sign-in closed on a reused client, not just the first time", async () => {
  const client = {
    getToken: async () => ({ tokens: { id_token: "some.jwt.token" } }),
    verifyIdToken: async () => ({
      getPayload: () => ({
        sub: "google-sub-1",
        email: "person@example.com",
        email_verified: true,
        name: "Person",
      }),
    }),
  };
  const service = serviceWithSharedClient(client);

  // First call succeeds and would, on the real library, populate the
  // shared client's cert cache.
  await service.resolveProfile("auth-code", "verifier");

  // Second call on the SAME shared client hits a cert-fetch failure —
  // reuse must not paper over this with a stale "it worked last time".
  client.verifyIdToken = async () => {
    const err = Object.assign(
      new Error(
        "Failed to retrieve verification certificates: Request failed with status code 403",
      ),
      { status: 403 },
    );
    throw err;
  };

  await assert.rejects(
    () => service.resolveProfile("auth-code-2", "verifier-2"),
    (error: unknown) => {
      assert.ok(error instanceof GoogleOAuthStageError);
      assert.equal(error.stage, "id_token_verification");
      assert.equal(error.reason, "certificate_fetch_forbidden");
      return true;
    },
  );
});
