import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  MonidAuthError,
  MonidAuthManager,
  renderOAuthCallbackHtml,
} from "../packages/agentcut/src/studio/monid/auth.ts";
import {
  assertZeroPrice,
  MONID_TIKTOK_PROFILE_ENDPOINT,
  MONID_TIKTOK_SEARCH_ENDPOINT,
  MonidServiceError,
  MonidViralService,
} from "../packages/agentcut/src/studio/monid/service.ts";
import {
  adaptationSelectionSchema,
  buildInitialReferenceRecipe,
  buildMakeMyVersionPrompt,
  readReferenceRecipe,
  referenceRecipeSchema,
  writeReferenceRecipe,
} from "../packages/agentcut/src/studio/reference-recipe.ts";
import { ensureFfmpeg, probeAudio, ReferenceImports } from "../packages/agentcut/src/studio/references.ts";
import { StudioHost } from "../packages/agentcut/src/studio/host.ts";
import { handleStudioHttp } from "../packages/agentcut/src/studio/http.ts";
import { registerStudioTools } from "../packages/agentcut/src/studio/tools.ts";
import { workspacePaths } from "../packages/agentcut/src/studio/workspace.ts";
import {
  formatCompactCount,
  parseCompactCount,
  tiktokEmbedUrl,
} from "../lib/studio/style-spy.ts";

// ---------------------------------------------------------------------------
// Mock OAuth server helper

function createMockOAuthEnv(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "monid-auth-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const authPath = join(dir, "monid-auth.json");
  let clock = overrides.startNow ?? 1_750_000_000_000;
  let openedUrl = null;
  let registerCount = 0;
  let refreshCount = 0;
  const revokedTokens = [];
  const statuses = [];
  const issuedCodes = new Map();
  let nextRefreshVersion = 1;

  const issuer = "https://clerk.test.monid.ai";
  const mcpUrl = "https://mcp.test.monid.ai/v1";

  const fetchFn = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/.well-known/oauth-protected-resource/v1")) {
      return new Response(
        JSON.stringify({
          resource: mcpUrl,
          authorization_servers: [issuer],
          scopes_supported: ["openid", "profile", "email", "offline_access", "user:org:read"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/.well-known/oauth-authorization-server")) {
      return new Response(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/oauth/authorize`,
          token_endpoint: `${issuer}/oauth/token`,
          revocation_endpoint: `${issuer}/oauth/token/revoke`,
          registration_endpoint: "https://mcp.test.monid.ai/oauth/register",
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          code_challenge_methods_supported: ["S256"],
          authorization_response_iss_parameter_supported: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === "https://mcp.test.monid.ai/oauth/register") {
      registerCount += 1;
      const body = JSON.parse(String(init.body ?? "{}"));
      assert.equal(body.token_endpoint_auth_method, "none");
      return new Response(
        JSON.stringify({
          client_id: `dyn_client_${registerCount}`,
          redirect_uris: body.redirect_uris,
          token_endpoint_auth_method: "none",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }
    if (url === `${issuer}/oauth/token`) {
      const form = new URLSearchParams(String(init.body ?? ""));
      const grantType = form.get("grant_type");
      if (grantType === "authorization_code") {
        if (overrides.beforeExchange) await overrides.beforeExchange();
        const code = form.get("code");
        const verifier = form.get("code_verifier");
        const expected = issuedCodes.get(code);
        if (!expected) {
          return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
        }
        const computed = createHash("sha256").update(verifier ?? "").digest("base64url");
        if (computed !== expected.codeChallenge) {
          return new Response(JSON.stringify({ error: "invalid_grant", error_description: "PKCE mismatch" }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            access_token: "secret-access-token-initial",
            refresh_token: "secret-refresh-token-v0",
            token_type: "Bearer",
            expires_in: overrides.expiresIn ?? 300,
            scope: "openid profile email offline_access user:org:read",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (grantType === "refresh_token") {
        refreshCount += 1;
        if (overrides.onRefresh) {
          return overrides.onRefresh(form, refreshCount);
        }
        if (overrides.refreshDelayMs) {
          await new Promise((r) => setTimeout(r, overrides.refreshDelayMs));
        }
        const v = nextRefreshVersion++;
        return new Response(
          JSON.stringify({
            access_token: `secret-access-token-v${v}`,
            refresh_token: `secret-refresh-token-v${v}`,
            token_type: "Bearer",
            expires_in: 600,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
    }
    if (url === `${issuer}/oauth/token/revoke`) {
      const form = new URLSearchParams(String(init.body ?? ""));
      revokedTokens.push(form.get("token"));
      return new Response("", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const auth = new MonidAuthManager({
    mcpUrl,
    getRedirectUri: () => "http://127.0.0.1:32118/studio/monid/callback",
    storagePath: () => authPath,
    fetchFn,
    openBrowser: (url) => {
      openedUrl = url;
    },
    now: () => clock,
    onStatusChange: (status) => statuses.push(status),
  });

  function issueCodeForOpenedAuthUrl() {
    const parsed = new URL(openedUrl);
    const code = `auth_code_${Math.random().toString(36).slice(2)}`;
    issuedCodes.set(code, {
      codeChallenge: parsed.searchParams.get("code_challenge"),
      state: parsed.searchParams.get("state"),
    });
    return { code, state: parsed.searchParams.get("state"), parsed };
  }

  return {
    auth,
    authPath,
    issuer,
    advance: (ms) => {
      clock += ms;
    },
    getOpenedUrl: () => openedUrl,
    getRegisterCount: () => registerCount,
    getRefreshCount: () => refreshCount,
    revokedTokens,
    statuses,
    issueCodeForOpenedAuthUrl,
  };
}

// ---------------------------------------------------------------------------
// 1. OAuth tests: PKCE S256, state mismatch, issuer mismatch, cancel, expiry, refresh, rotation, concurrency, revocation

test("Monid OAuth enforces PKCE S256, state/issuer validation, expiry, cancellation, and hides credentials", async (t) => {
  const env = createMockOAuthEnv(t);
  assert.equal(env.auth.status().connected, false);

  // Start connect
  const started = await env.auth.startConnect();
  assert.equal(started.status.connecting, true);
  assert.equal(started.status.connected, false);
  const authUrl = new URL(env.getOpenedUrl());
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authUrl.searchParams.get("resource"), "https://mcp.test.monid.ai/v1");
  assert.equal(authUrl.searchParams.get("redirect_uri"), "http://127.0.0.1:32118/studio/monid/callback");
  assert.ok(authUrl.searchParams.get("state").length >= 32);

  // State mismatch rejected and does not connect
  const mismatch = await env.auth.handleCallback(
    new URL("http://127.0.0.1:32118/studio/monid/callback?code=abc&state=wrong-state"),
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, "oauth_invalid_state");
  assert.equal(env.auth.status().connected, false);

  // Cancel connect clears pending state
  const cancelledStatus = env.auth.cancelConnect();
  assert.equal(cancelledStatus.connecting, false);
  assert.equal(cancelledStatus.connected, false);

  // Expired attempt rejected
  await env.auth.startConnect();
  const { code: expiredCode, state: expiredState } = env.issueCodeForOpenedAuthUrl();
  env.advance(11 * 60_000);
  const expired = await env.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${expiredCode}&state=${expiredState}&iss=${encodeURIComponent(env.issuer)}`),
  );
  assert.equal(expired.ok, false);
  assert.equal(expired.code, "oauth_expired");
  assert.equal(env.auth.status().connected, false);

  // Access denied cancellation
  await env.auth.startConnect();
  const deniedState = new URL(env.getOpenedUrl()).searchParams.get("state");
  const denied = await env.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?error=access_denied&state=${deniedState}`),
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "oauth_cancelled");
  assert.equal(env.auth.status().connected, false);

  // Issuer mismatch rejected
  await env.auth.startConnect();
  const badIss = env.issueCodeForOpenedAuthUrl();
  const issFail = await env.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${badIss.code}&state=${badIss.state}&iss=https://evil.example`),
  );
  assert.equal(issFail.ok, false);
  assert.equal(issFail.code, "oauth_invalid_state");
  assert.equal(env.auth.status().connected, false);

  // Valid PKCE callback completes connection and stores tokens locally only
  await env.auth.startConnect();
  const valid = env.issueCodeForOpenedAuthUrl();
  const ok = await env.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${valid.code}&state=${valid.state}&iss=${encodeURIComponent(env.issuer)}`),
  );
  assert.equal(ok.ok, true);
  assert.equal(env.auth.status().connected, true);
  assert.equal(env.getRegisterCount(), 1, "reuses dynamically registered client for the same issuer & redirectUri");

  // Replay of same callback fails
  const replay = await env.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${valid.code}&state=${valid.state}&iss=${encodeURIComponent(env.issuer)}`),
  );
  assert.equal(replay.ok, false);

  // Public status & callback HTML never contain secrets
  const statusJson = JSON.stringify(env.auth.status());
  const html = renderOAuthCallbackHtml(ok);
  for (const secret of ["secret-access-token-initial", "secret-refresh-token-v0", valid.code]) {
    assert.ok(!statusJson.includes(secret), `status leaked ${secret}`);
    assert.ok(!html.includes(secret), `callback HTML leaked ${secret}`);
  }
});

test("Monid OAuth coordinates concurrent refreshes with rotation, handles revoked tokens, and revokes on disconnect", async (t) => {
  const env = createMockOAuthEnv(t, { expiresIn: 120, refreshDelayMs: 40 });
  await env.auth.startConnect();
  const valid = env.issueCodeForOpenedAuthUrl();
  await env.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${valid.code}&state=${valid.state}&iss=${encodeURIComponent(env.issuer)}`),
  );

  // Advance near expiry so proactive refresh triggers
  env.advance(90_000);
  const tokens = await Promise.all([
    env.auth.getValidAccessToken(),
    env.auth.getValidAccessToken(),
    env.auth.getValidAccessToken(),
    env.auth.getValidAccessToken(),
    env.auth.getValidAccessToken(),
  ]);
  assert.equal(env.getRefreshCount(), 1, "concurrent callers share one single-flight refresh");
  assert.deepEqual(new Set(tokens), new Set(["secret-access-token-v1"]));

  // Stored refresh token was rotated on disk
  const stored = JSON.parse(readFileSync(env.authPath, "utf8"));
  assert.equal(stored.tokens.refreshToken, "secret-refresh-token-v1");

  // Disconnect revokes remotely and deletes local credential file
  const disc = await env.auth.disconnect();
  assert.equal(disc.disconnected, true);
  assert.equal(disc.revokedRemotely, true);
  assert.ok(env.revokedTokens.includes("secret-refresh-token-v1"));
  assert.ok(env.revokedTokens.includes("secret-access-token-v1"));
  assert.equal(existsSync(env.authPath), false);
  assert.equal(env.auth.status().connected, false);

  // Revoked/invalid refresh token marks reconnectRequired
  const env2 = createMockOAuthEnv(t, {
    expiresIn: 60,
    onRefresh: () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
  });
  await env2.auth.startConnect();
  const valid2 = env2.issueCodeForOpenedAuthUrl();
  await env2.auth.handleCallback(
    new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${valid2.code}&state=${valid2.state}&iss=${encodeURIComponent(env2.issuer)}`),
  );
  env2.advance(120_000);
  await assert.rejects(
    env2.auth.getValidAccessToken(),
    (err) => err instanceof MonidAuthError && err.code === "reconnect_required",
  );
  assert.equal(env2.auth.status().connected, false);
  assert.equal(env2.auth.status().reconnectRequired, true);
});

// ---------------------------------------------------------------------------
// 2. Monid Service tests: zero-price enforcement, maxCost: 0, async runs, provider errors, filters, dedup, cache, concurrency, Dubai chocolate smoke

function makeMockMcp(handlers) {
  const calls = [];
  const client = {
    async listTools() {
      return {
        tools: [
          { name: "monid_inspect", inputSchema: { type: "object", properties: { provider: {}, endpoint: {} } } },
          {
            name: "monid_run",
            inputSchema: {
              type: "object",
              properties: { provider: {}, endpoint: {}, maxCost: {}, input: {}, idempotencyKey: {} },
            },
          },
          { name: "monid_get_run", inputSchema: { type: "object", properties: { runId: {} } } },
        ],
      };
    },
    async callTool(params, options) {
      calls.push(params);
      const out = await handlers(params.name, params.arguments, options?.signal);
      return { content: [{ type: "text", text: JSON.stringify(out) }] };
    },
    async close() {},
  };
  return { client, calls };
}

test("Monid service refuses nonzero prices, disallows unapproved endpoints, and enforces maxCost: 0 + idempotency keys", async (t) => {
  const env = createMockOAuthEnv(t);

  // Direct assertZeroPrice checks
  assert.throws(() => assertZeroPrice({ price: { type: "PER_CALL", amount: { value: 0.01, currency: "USD" } } }, "/free/tiktok/search"), /not confirmed to be \$0/);
  assert.throws(() => assertZeroPrice({ price: { type: "PER_CALL", amount: { value: 0, currency: "USD" }, flatFee: { value: 0.005, currency: "USD" } } }, "/free/tiktok/search"), /flatFee/);
  assert.throws(() => assertZeroPrice({ price: {} }, "/free/tiktok/search"), /not confirmed to be \$0/);
  assert.doesNotThrow(() => assertZeroPrice({ price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } }, "/free/tiktok/search"));

  // Paid endpoint refused BEFORE monid_run is ever called
  const paidMock = makeMockMcp(async (tool) => {
    if (tool === "monid_inspect") {
      return { provider: "sft", endpoint: MONID_TIKTOK_SEARCH_ENDPOINT, price: { type: "PER_CALL", amount: { value: 0.02, currency: "USD" } } };
    }
    throw new Error("monid_run must never be called for a paid endpoint");
  });
  const paidService = new MonidViralService({ auth: env.auth, createClient: async () => paidMock.client });
  await assert.rejects(
    paidService.searchTikTok({ query: "coffee" }),
    (err) => err instanceof MonidServiceError && err.code === "paid_endpoint_refused",
  );
  assert.deepEqual(paidMock.calls.map((c) => c.name), ["monid_inspect"]);

  // Disallowed endpoint refused
  await assert.rejects(
    paidService.runFreeEndpoint("/paid/tiktok/search", { query: "coffee" }),
    (err) => err instanceof MonidServiceError && err.code === "endpoint_disallowed",
  );

  // Retry on 409 IDEMPOTENCY_KEY_IN_USE reuses exact same idempotency key and enforces maxCost: 0
  let runAttempts = 0;
  const seenKeys = [];
  const retryMock = makeMockMcp(async (tool, args) => {
    if (tool === "monid_inspect") {
      return { provider: "sft", endpoint: args.endpoint, price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } };
    }
    if (tool === "monid_run") {
      assert.equal(args.maxCost, 0);
      assert.ok(typeof args.idempotencyKey === "string" && args.idempotencyKey.length > 10);
      seenKeys.push(args.idempotencyKey);
      runAttempts += 1;
      if (runAttempts === 1) return { code: 409, errorCode: "IDEMPOTENCY_KEY_IN_USE", message: "still starting" };
      return {
        runId: "run_async_1",
        status: "RUNNING",
        providerResponse: {},
      };
    }
    if (tool === "monid_get_run") {
      return {
        runId: "run_async_1",
        status: "COMPLETED",
        providerResponse: { httpStatus: 200 },
        output: { items: [] },
      };
    }
  });
  const retryService = new MonidViralService({
    auth: env.auth,
    createClient: async () => retryMock.client,
    pollIntervalsMs: [10],
  });
  const res = await retryService.searchTikTok({ query: "coffee" });
  assert.equal(res.fetchedCandidates, 0);
  assert.equal(seenKeys.length, 2);
  assert.equal(seenKeys[0], seenKeys[1], "safe retry reuses the same idempotency key");
});

test("Monid service detects provider HTTP errors even on COMPLETED and stops local polling on cancel", async (t) => {
  const env = createMockOAuthEnv(t);

  // Provider HTTP 500 inside COMPLETED run
  const errMock = makeMockMcp(async (tool, args) => {
    if (tool === "monid_inspect") {
      return { provider: "sft", endpoint: args.endpoint, price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } };
    }
    return {
      runId: "run_err",
      status: "COMPLETED",
      providerResponse: { httpStatus: 500, error: "Upstream TikTok failure" },
      output: null,
    };
  });
  const errService = new MonidViralService({ auth: env.auth, createClient: async () => errMock.client });
  await assert.rejects(
    errService.searchTikTok({ query: "coffee" }),
    (err) => err instanceof MonidServiceError && err.code === "provider_error" && err.details?.httpStatus === 500,
  );

  // Async polling cancellation stops locally without claiming remote cancel
  const slowMock = makeMockMcp(async (tool, args) => {
    if (tool === "monid_inspect") {
      return { provider: "sft", endpoint: args.endpoint, price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } };
    }
    return { runId: "run_slow", status: "RUNNING" };
  });
  const slowService = new MonidViralService({
    auth: env.auth,
    createClient: async () => slowMock.client,
    pollIntervalsMs: [200],
  });
  const pending = slowService.searchTikTok({ query: "slow query" }, { searchId: "s-cancel" });
  setTimeout(() => {
    const cancelRes = slowService.cancelSearch("s-cancel");
    assert.equal(cancelRes.cancelled, true);
    assert.match(cancelRes.note, /may still finish/i);
  }, 30);
  await assert.rejects(pending, (err) => err instanceof MonidServiceError && err.code === "cancelled");
});

test("Dubai chocolate smoke test: deduplicates, filters views before profiles, bounds concurrency, handles unknown followers, and caches", async (t) => {
  const env = createMockOAuthEnv(t);
  let searchCalls = 0;
  let profileCalls = 0;
  let inFlightProfiles = 0;
  let maxInFlightProfiles = 0;
  const requestedProfiles = [];

  const mock = makeMockMcp(async (tool, args) => {
    if (tool === "monid_inspect") {
      return { provider: "sft", endpoint: args.endpoint, price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } };
    }
    if (tool === "monid_run" && args.endpoint === MONID_TIKTOK_SEARCH_ENDPOINT) {
      searchCalls += 1;
      return {
        runId: `search_${searchCalls}`,
        status: "COMPLETED",
        providerResponse: { httpStatus: 200 },
        output: {
          items: [
            // Qualifying: 15M views, 45K followers
            { id: "7300000000000000001", url: "https://www.tiktok.com/@smallchef/video/7300000000000000001", author: { handle: "smallchef", displayName: "Small Chef" }, text: "Homemade Dubai chocolate crunch test", views: 15_000_000, likes: 1_200_000, comments: 8000, shares: 40000, durationSeconds: 28, postedAt: "2026-11-20T12:00:00Z", thumbnailUrl: "https://p16.tiktokcdn.com/thumb1.jpg" },
            // Duplicate video ID (must be deduplicated)
            { id: "7300000000000000001", url: "https://www.tiktok.com/@smallchef/video/7300000000000000001", author: { handle: "smallchef" }, text: "Duplicate", views: 15_000_000, likes: 1_200_000 },
            // Second video from same qualifying creator (profile must be fetched only ONCE)
            { id: "7300000000000000002", url: "https://www.tiktok.com/@smallchef/video/7300000000000000002", author: { handle: "@SmallChef" }, text: "Dubai chocolate part 2", views: 11_000_000, likes: 900_000, durationSeconds: 19 },
            // Low views (must be filtered out BEFORE profile lookup!)
            { id: "7300000000000000003", url: "https://www.tiktok.com/@lowviews/video/7300000000000000003", author: { handle: "lowviews" }, text: "Under 10M", views: 500_000, likes: 10_000 },
            // High views, mega creator (> 100k followers, excluded by maxFollowers)
            { id: "7300000000000000004", url: "https://www.tiktok.com/@megacreator/video/7300000000000000004", author: { handle: "megacreator" }, text: "Mega Dubai chocolate", views: 25_000_000, likes: 2_500_000 },
            // High views, unavailable/404 profile (unknown followers MUST NOT be treated as 0!)
            { id: "7300000000000000005", url: "https://www.tiktok.com/@ghostcreator/video/7300000000000000005", author: { handle: "ghostcreator" }, text: "Unavailable profile", views: 12_000_000, likes: 700_000 },
            // More distinct creators to test bounded concurrency (<= 3)
            { id: "7300000000000000006", url: "https://www.tiktok.com/@baker3/video/7300000000000000006", author: { handle: "baker3" }, text: "Pistachio kataifi bar", views: 10_500_000, likes: 600_000 },
            { id: "7300000000000000007", url: "https://www.tiktok.com/@baker4/video/7300000000000000007", author: { handle: "baker4" }, text: "Crunchy chocolate ASMR", views: 14_000_000, likes: 800_000 },
          ],
        },
      };
    }
    if (tool === "monid_run" && args.endpoint === MONID_TIKTOK_PROFILE_ENDPOINT) {
      const handle = String(args.input?.body?.handle ?? "");
      requestedProfiles.push(handle);
      profileCalls += 1;
      inFlightProfiles += 1;
      maxInFlightProfiles = Math.max(maxInFlightProfiles, inFlightProfiles);
      await new Promise((r) => setTimeout(r, 20));
      inFlightProfiles -= 1;

      if (handle === "ghostcreator") {
        return { runId: "prof_404", status: "COMPLETED", providerResponse: { httpStatus: 404, error: "Not found" }, output: null };
      }
      const counts = { smallchef: 45_000, megacreator: 2_400_000, baker3: 82_000, baker4: 150_000 };
      return {
        runId: `prof_${handle}`,
        status: "COMPLETED",
        providerResponse: { httpStatus: 200 },
        output: { handle, displayName: handle, followers: counts[handle] ?? null, verified: false, private: false },
      };
    }
  });

  const service = new MonidViralService({ auth: env.auth, createClient: async () => mock.client });
  const result = await service.searchTikTok({
    query: "Dubai chocolate",
    sortBy: "most-liked",
    postedWithin: "any",
    minViews: 10_000_000,
    maxFollowers: 100_000,
    limit: 20,
  });

  assert.equal(searchCalls, 1);
  assert.equal(result.fetchedCandidates, 7, "duplicate video ID removed");
  assert.equal(result.afterViewsFilter, 6, "lowviews filtered before profile lookup");
  assert.ok(!requestedProfiles.includes("lowviews"), "never fetched profile for candidate below minViews");
  assert.equal(requestedProfiles.filter((h) => h === "smallchef").length, 1, "creator profile deduplicated");
  assert.ok(maxInFlightProfiles <= 3, `profile concurrency stayed bounded (${maxInFlightProfiles})`);
  assert.equal(result.excludedUnknownFollowers, 1, "ghostcreator excluded honestly, not treated as 0");
  assert.deepEqual(
    result.items.map((item) => [item.id, item.authorHandle, item.currentFollowers]),
    [
      ["7300000000000000001", "smallchef", 45_000],
      ["7300000000000000002", "smallchef", 45_000],
      ["7300000000000000006", "baker3", 82_000],
    ],
  );
  // Verify no fabricated location field exists on results
  assert.equal("location" in result.items[0], false);

  // Repeat search with relaxed maxFollowers reuses BOTH search cache and profile cache (0 new calls!)
  const second = await service.searchTikTok({
    query: "Dubai chocolate",
    sortBy: "most-liked",
    postedWithin: "any",
    minViews: 10_000_000,
    maxFollowers: null,
    limit: 20,
  });
  assert.equal(second.cachedSearch, true);
  assert.equal(searchCalls, 1);
  assert.equal(profileCalls, 5, "all profiles served from cache");
  const ghost = second.items.find((i) => i.authorHandle === "ghostcreator");
  assert.equal(ghost.currentFollowers, null, "unknown follower count stays null, never 0");
  assert.equal(ghost.profileStatus, "unavailable");
});

test("Monid service handles mid-enrichment quota gracefully with partial results", async (t) => {
  const env = createMockOAuthEnv(t);
  const mock = makeMockMcp(async (tool, args) => {
    if (tool === "monid_inspect") {
      return { provider: "sft", endpoint: args.endpoint, price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } };
    }
    if (args.endpoint === MONID_TIKTOK_SEARCH_ENDPOINT) {
      return {
        runId: "s_quota",
        status: "COMPLETED",
        providerResponse: { httpStatus: 200 },
        output: {
          items: [
            { id: "7300000000000000010", url: "https://www.tiktok.com/@c1/video/7300000000000000010", author: { handle: "c1" }, text: "One", views: 5_000_000, likes: 100_000 },
            { id: "7300000000000000011", url: "https://www.tiktok.com/@c2/video/7300000000000000011", author: { handle: "c2" }, text: "Two", views: 6_000_000, likes: 200_000 },
          ],
        },
      };
    }
    const handle = args.input?.body?.handle;
    if (handle === "c1") {
      return { runId: "p1", status: "COMPLETED", providerResponse: { httpStatus: 200 }, output: { handle: "c1", followers: 12_000 } };
    }
    return { runId: "p2", status: "COMPLETED", providerResponse: { httpStatus: 429, error: "Rate limit exceeded" }, output: null };
  });

  const service = new MonidViralService({ auth: env.auth, createClient: async () => mock.client });
  const result = await service.searchTikTok({ query: "test", limit: 20 });
  assert.equal(result.partial, true);
  assert.equal(result.items.length, 2);
  assert.ok(result.warnings.some((w) => /limit was reached/i.test(w)));
});

// ---------------------------------------------------------------------------
// 3. Reference analysis, audio probe, v3 recipe schema, partial evidence, and adaptation prompt tests

test("Reference recipe handles speech, silent videos, partial evidence, persistence, and adaptation options", async (t) => {
  const ffmpeg = await ensureFfmpeg();
  const root = mkdtempSync(join(tmpdir(), "style-spy-viral-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = workspacePaths(root);
  const project = join(paths.projects, "demo");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "project.json"), JSON.stringify({ version: 1, name: "Demo", fps: 30, durationInFrames: 90, background: "#000000", variants: { mobile: { width: 1080, height: 1920 } }, defaultVariant: "mobile" }));

  // Generate a short silent video in assets/references/ref1/video.mp4
  const refDir = join(project, "assets/references/ref1");
  mkdirSync(refDir, { recursive: true });
  const videoPath = "assets/references/ref1/video.mp4";
  execFileSync(ffmpeg, [
    "-loglevel", "error",
    "-f", "lavfi", "-i", "color=black:s=180x320:r=30",
    "-frames:v", "45", "-c:v", "libx264", join(project, videoPath),
  ]);

  const imports = new ReferenceImports(paths, () => {}, () => {});
  const job = await imports.wait(imports.prepare("demo", videoPath).id);
  assert.equal(job.stage, "ready", job.error?.message);

  const reference = JSON.parse(readFileSync(join(refDir, "reference.json"), "utf8"));
  assert.equal(reference.audio.hasAudio, false);
  assert.equal(reference.audio.isSilent, true);

  // Build v3 recipe for silent video (no speech, unclear hook, no CTA)
  const silentRecipe = buildInitialReferenceRecipe({
    dir: "assets/references/ref1",
    reference,
    transcript: null,
    transcriptPath: null,
    transcriptStatus: "no_speech",
    transcriptNote: "Silent clip",
  });
  assert.equal(silentRecipe.version, 3);
  assert.equal(silentRecipe.evidence.audio, "silent");
  assert.equal(silentRecipe.evidence.transcript, "no_speech");
  assert.equal(silentRecipe.hook.mechanism, "unclear");
  assert.equal(silentRecipe.structure.hasCta, null);
  assert.ok(silentRecipe.observations.measuredFacts.length >= 3);
  assert.ok(silentRecipe.observations.interpretations.length >= 1);

  // Persist & read back
  writeReferenceRecipe(paths, "demo", videoPath, silentRecipe);
  const loaded = readReferenceRecipe(paths, "demo", "assets/references/ref1");
  assert.deepEqual(loaded, silentRecipe);
  assert.equal(referenceRecipeSchema.safeParse(loaded).success, true);

  // The page must not present the heuristic recipe as a completed review.
  let saveInspected = false;
  const reviewed = structuredClone(silentRecipe);
  reviewed.evidence.visualInspection = "agent_inspected";
  const reviewHost = {
    paths,
    analyzeReferenceRecipe: async () => ({ recipe: silentRecipe, recipePath: silentRecipe.artifacts.recipe }),
    chat: {
      runningSlug: () => null,
      queued: () => [],
      send: async (_slug, prompt, _context, agent, model, effort) => {
        assert.match(prompt, /Analyze this reference only/);
        assert.match(prompt, /Do not edit the project/);
        assert.deepEqual({ agent, model, effort }, { agent: "codex", model: "chosen-model", effort: "high" });
        if (saveInspected) writeReferenceRecipe(paths, "demo", videoPath, reviewed);
        return { userMessageId: "review-user" };
      },
      history: () => ({ messages: [{ id: "review-user", role: "user" }, { id: "review-answer", role: "assistant", status: "done" }], running: null }),
    },
  };
  const agentSelection = { agent: "codex", model: "chosen-model", effort: "high" };
  await assert.rejects(StudioHost.prototype.inspectReferenceRecipe.call(reviewHost, "demo", videoPath, agentSelection), /did not save a visually inspected/);
  saveInspected = true;
  const inspected = await StudioHost.prototype.inspectReferenceRecipe.call(reviewHost, "demo", videoPath, agentSelection);
  assert.equal(inspected.recipe.evidence.visualInspection, "agent_inspected");

  // Recipe with transcribed spoken curiosity hook + CTA
  const spokenRecipe = buildInitialReferenceRecipe({
    dir: "assets/references/ref1",
    reference: {
      ...reference,
      audio: { hasAudio: true, codec: "aac", sampleRate: 48000, channels: "stereo", meanVolumeDb: -16, maxVolumeDb: -1, isSilent: false },
      discovery: { provider: "monid", platform: "tiktok", videoId: "7300000000000000001", creatorHandle: "smallchef", views: 15_000_000, currentFollowers: 45_000 },
    },
    transcript: {
      text: "Why does nobody tell you this chocolate trick? Follow for part two.",
      words: [
        { text: "Why", start: 0.1, end: 0.3, from: 3, to: 9 },
        { text: "does", start: 0.3, end: 0.5, from: 9, to: 15 },
        { text: "nobody", start: 0.5, end: 0.8, from: 15, to: 24 },
        { text: "tell", start: 0.8, end: 1.0, from: 24, to: 30 },
        { text: "you", start: 1.0, end: 1.2, from: 30, to: 36 },
        { text: "this?", start: 1.2, end: 1.4, from: 36, to: 42 },
        { text: "Follow", start: 1.2, end: 1.45, from: 36, to: 44 },
      ],
      segments: [],
      language: "en",
      provider: "local",
    },
    transcriptPath: "assets/references/ref1/transcript.json",
    transcriptStatus: "available",
  });
  assert.equal(spokenRecipe.hook.mechanism, "curiosity");
  assert.equal(spokenRecipe.structure.hasCta, true);
  assert.equal(spokenRecipe.source.creatorHandle, "smallchef");
  assert.equal(spokenRecipe.source.discovery?.currentFollowers, 45_000);

  // Adaptation options validation & prompt handoff
  assert.throws(() => adaptationSelectionSchema.parse({ hook: false, structure: false, editingStyle: false }));

  const subsetPrompt = buildMakeMyVersionPrompt({
    referencePath: videoPath,
    recipePath: "assets/references/ref1/recipe.json",
    selection: { hook: true, structure: false, editingStyle: true },
    blank: false,
    notes: "Keep my blue brand palette",
    attribution: { url: "https://www.tiktok.com/@smallchef/video/7300000000000000001", creatorHandle: "smallchef" },
  });
  assert.match(subsetPrompt, /Selected aspects to apply: Hook, Editing style \(do NOT force Narrative structure\)/);
  assert.match(subsetPrompt, /@smallchef/);
  assert.match(subsetPrompt, /Never reuse the reference's people, footage, branding, or music/);
  assert.match(subsetPrompt, /Never invent product capabilities, results, statistics, or testimonials/);
  assert.match(subsetPrompt, /Keep my blue brand palette/);

  const emptyPrompt = buildMakeMyVersionPrompt({
    referencePath: videoPath,
    recipePath: "assets/references/ref1/recipe.json",
    selection: { hook: true, structure: true, editingStyle: true },
    blank: true,
    topic: "My artisan espresso machine",
  });
  assert.match(emptyPrompt, /It's about: My artisan espresso machine/);
  assert.match(emptyPrompt, /Empty project/);
});

// ---------------------------------------------------------------------------
// 4. Shared MCP registration & helper RPC boundary checks (Claude Code + Codex parity, no leaked credentials)

test("Shared MCP server exposes viral discovery & recipe tools and helper RPC excludes credentials", async (t) => {
  const registered = [];
  const fakeServer = {
    registerTool(name) {
      registered.push(name);
    },
  };
  registerStudioTools(fakeServer);
  assert.ok(registered.includes("agentcut_viral_status"));
  assert.ok(registered.includes("agentcut_viral_plan"));
  assert.ok(registered.includes("agentcut_viral_search"));
  assert.ok(registered.includes("agentcut_reference_recipe"));
  assert.ok(registered.includes("agentcut_import_reference"));

  // Verify StudioHost exposes matching page RPC & MCP local status without credentials
  const root = mkdtempSync(join(tmpdir(), "agentcut-host-monid-"));
  const authFile = join(root, "monid-auth.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const prevEnv = process.env.AGENTCUT_MONID_AUTH;
  process.env.AGENTCUT_MONID_AUTH = authFile;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.AGENTCUT_MONID_AUTH;
    else process.env.AGENTCUT_MONID_AUTH = prevEnv;
  });

  writeFileSync(
    authFile,
    JSON.stringify({
      version: 1,
      client: { clientId: "cid_1", clientSecret: "top-secret-client", redirectUri: "http://127.0.0.1:32118/studio/monid/callback", issuer: "https://clerk.app.monid.ai", issuedAt: Date.now() },
      tokens: { accessToken: "top-secret-access", refreshToken: "top-secret-refresh", tokenType: "Bearer", expiresAt: Date.now() + 600_000, issuer: "https://clerk.app.monid.ai", resource: "https://mcp.monid.ai/v1" },
      workspaceLabel: "My Team",
      updatedAt: Date.now(),
    }),
  );

  const host = new StudioHost({
    paths: workspacePaths(root),
    port: 32118,
    allowedOrigins: ["http://localhost:3000", "https://agentcut.synteq.app"],
    allowBash: false,
  });
  t.after(() => host.stop());

  const pageStatus = await host.handlePageRequest("studio.monid.status", {});
  const mcpStatus = await host.handleLocalCall("studio.local.viral_status", {});
  for (const payload of [JSON.stringify(pageStatus), JSON.stringify(mcpStatus)]) {
    assert.ok(payload.includes('"connected":true'));
    assert.ok(payload.includes("My Team"));
    for (const secret of ["top-secret-access", "top-secret-refresh", "top-secret-client"]) {
      assert.ok(!payload.includes(secret), `leaked ${secret}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. UI helper formatting & embed URL validation

test("cancelled OAuth exchanges cannot restore credentials", async (t) => {
  let release;
  let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const env = createMockOAuthEnv(t, { beforeExchange: async () => { entered(); await gate; } });
  await env.auth.startConnect();
  const { code, state } = env.issueCodeForOpenedAuthUrl();
  const result = env.auth.handleCallback(new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${code}&state=${state}`));
  await waiting;
  env.auth.cancelConnect();
  release();
  assert.equal((await result).ok, false);
  assert.equal(env.auth.status().connected, false);
  assert.ok(!JSON.parse(readFileSync(env.authPath, "utf8")).tokens);
});

test("disconnect invalidates an in-flight token refresh", async (t) => {
  let release;
  let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const env = createMockOAuthEnv(t, { onRefresh: async () => {
    entered();
    await gate;
    return new Response(JSON.stringify({ access_token: "late-token", refresh_token: "late-refresh", expires_in: 600 }));
  } });
  await env.auth.startConnect();
  const { code, state } = env.issueCodeForOpenedAuthUrl();
  await env.auth.handleCallback(new URL(`http://127.0.0.1:32118/studio/monid/callback?code=${code}&state=${state}`));
  const refresh = env.auth.getValidAccessToken({ forceRefresh: true });
  const rejected = assert.rejects(refresh, /cancelled/);
  await waiting;
  await env.auth.disconnect();
  release();
  await rejected;
  assert.equal(env.auth.status().connected, false);
  assert.equal(existsSync(env.authPath), false);
});

test("UI formatting and TikTok embed URL helpers behave safely", () => {
  assert.equal(formatCompactCount(15_400_000), "15.4M");
  assert.equal(formatCompactCount(100_000), "100K");
  assert.equal(formatCompactCount(null), "—");
  assert.deepEqual(parseCompactCount("10M"), { value: 10_000_000, error: null });
  assert.deepEqual(parseCompactCount("100k"), { value: 100_000, error: null });
  assert.deepEqual(parseCompactCount("1,250"), { value: 1250, error: null });
  assert.deepEqual(parseCompactCount(""), { value: null, error: null });
  assert.ok(parseCompactCount("abc").error);

  assert.equal(
    tiktokEmbedUrl("7300000000000000001"),
    "https://www.tiktok.com/player/v1/7300000000000000001?controls=1&description=0&rel=0&music_info=0",
  );
  assert.equal(tiktokEmbedUrl("https://www.tiktok.com/@a/video/1"), null);
  assert.equal(tiktokEmbedUrl(null), null);
});

test("Monid OAuth HTTP callback rejects cross-origin/non-GET requests and sends strict no-store headers", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "monid-http-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const deps = {
    paths: workspacePaths(root),
    proxies: { request: () => ({ state: "none" }), filePath: () => null },
    getBundle: () => null,
    ensureBundle: async () => {},
    onUploaded: () => {},
    importFootage: () => ({ slug: "x" }),
    handleMonidCallback: async () => ({
      ok: true,
      status: 200,
      title: "Connected to Monid",
      message: "You can close this tab.",
    }),
  };

  function makeRes() {
    let status = 0;
    let headers = {};
    let body = "";
    return {
      writeHead(s, h) {
        status = s;
        headers = h ?? {};
      },
      end(chunk) {
        body = chunk ? String(chunk) : "";
      },
      snapshot: () => ({ status, headers, body }),
    };
  }

  // Reject POST
  const resPost = makeRes();
  await handleStudioHttp({ method: "POST", url: "/studio/monid/callback?code=1&state=2", headers: {} }, resPost, deps);
  assert.equal(resPost.snapshot().status, 403);

  // Reject cross-origin GET
  const resOrigin = makeRes();
  await handleStudioHttp({ method: "GET", url: "/studio/monid/callback?code=1&state=2", headers: { origin: "https://evil.example" } }, resOrigin, deps);
  assert.equal(resOrigin.snapshot().status, 403);

  // Allow direct browser navigation GET without Origin
  const resOk = makeRes();
  await handleStudioHttp({ method: "GET", url: "/studio/monid/callback?code=1&state=2", headers: {} }, resOk, deps);
  const snap = resOk.snapshot();
  assert.equal(snap.status, 200);
  assert.equal(snap.headers["cache-control"], "no-store");
  assert.equal(snap.headers["referrer-policy"], "no-referrer");
  assert.equal(snap.headers["x-content-type-options"], "nosniff");
  assert.match(snap.body, /Connected to Monid/);
});


test("audio after a silent first minute still requires transcription", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "late-audio-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ffmpeg = await ensureFfmpeg();
  const file = join(root, "late.wav");
  execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000:duration=1", "-af", "adelay=61000", "-c:a", "pcm_s16le", file]);
  const probe = await probeAudio(ffmpeg, file);
  assert.equal(probe.hasAudio, true);
  assert.equal(probe.isSilent, false);
  assert.ok(probe.maxVolumeDb > -55);
});

test("search deadline stops waiting for setup and prevents late endpoint calls", async () => {
  let connect;
  let calls = 0;
  const service = new MonidViralService({
    auth: {},
    createClient: () => new Promise(resolve => { connect = resolve; }),
  });
  const pending = service.searchTikTok({ query: "kitchen" }, { searchId: "deadline", timeoutMs: 20 });
  await assert.rejects(pending, error => error.code === "timeout");
  assert.equal(service.cancelSearch("deadline").cancelled, false);
  connect({ listTools: async () => ({ tools: [] }), callTool: async () => { calls++; }, close: async () => {} });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls, 0);
});

test("search deadline aborts an in-flight endpoint request", async () => {
  let signal;
  const mock = makeMockMcp(async (_name, _args, requestSignal) => {
    signal = requestSignal;
    return new Promise(() => {});
  });
  const service = new MonidViralService({ auth: {}, createClient: async () => mock.client });
  await assert.rejects(service.searchTikTok({ query: "kitchen" }, { timeoutMs: 20 }), error => error.code === "timeout");
  assert.equal(signal.aborted, true);
  assert.equal(mock.calls.length, 1);
});
