import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { debugLog } from "../../log.js";
import { openWebUrl } from "../reveal.js";

export const MONID_MCP_URL = "https://mcp.monid.ai/v1";
export const MONID_SIGNUP_URL = "https://app.monid.ai/?aid=6SFIUG4I";
export const MONID_SCOPES = "openid profile email offline_access user:org:read";

const ATTEMPT_TTL_MS = 10 * 60_000;
const EXPIRY_SKEW_MS = 60_000;
const METADATA_TTL_MS = 30 * 60_000;
const HTTP_TIMEOUT_MS = 15_000;
const REVOKE_TIMEOUT_MS = 5_000;

export type MonidAuthErrorCode =
  | "not_connected"
  | "reconnect_required"
  | "oauth_failed"
  | "oauth_cancelled"
  | "oauth_expired"
  | "oauth_invalid_state"
  | "discovery_failed";

export class MonidAuthError extends Error {
  constructor(
    readonly code: MonidAuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MonidAuthError";
  }
}

export interface MonidProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  scopes_supported?: string[];
}

export interface MonidAuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint?: string;
  registration_endpoint?: string;
  response_types_supported?: string[];
  grant_types_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
  code_challenge_methods_supported?: string[];
  scopes_supported?: string[];
  authorization_response_iss_parameter_supported?: boolean;
}

export interface MonidDiscovery {
  resource: string;
  metadata: MonidAuthorizationServerMetadata;
  fetchedAt: number;
}

interface StoredClient {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  issuer: string;
  issuedAt: number;
}

interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  scope?: string;
  expiresAt: number | null;
  issuer: string;
  resource: string;
}

interface StoredAuthFile {
  version: 1;
  client?: StoredClient;
  tokens?: StoredTokens;
  workspaceId?: string | null;
  workspaceLabel?: string | null;
  reconnectRequired?: boolean;
  updatedAt: number;
}

interface PendingAttempt {
  id: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
  discovery: MonidDiscovery;
  client: StoredClient;
  createdAt: number;
  expiresAt: number;
}

/** Public status returned to UI and MCP tools. Never contains tokens, verifiers, or secrets. */
export interface MonidAuthStatus {
  connected: boolean;
  connecting: boolean;
  reconnectRequired: boolean;
  expiresAt: number | null;
  workspaceLabel: string | null;
  lastError: string | null;
  signupUrl: string;
}

export interface MonidCallbackResult {
  ok: boolean;
  status: number;
  title: string;
  message: string;
  code?: MonidAuthErrorCode;
}

export interface MonidAuthOptions {
  mcpUrl?: string;
  getRedirectUri: () => string;
  storagePath?: () => string;
  fetchFn?: typeof fetch;
  openBrowser?: (url: string) => Promise<void> | void;
  now?: () => number;
  onStatusChange?: (status: MonidAuthStatus) => void;
  /** Test-only override for loopback mock OAuth servers. */
  allowLoopbackEndpoints?: boolean;
}

function defaultAuthPath() {
  return process.env.AGENTCUT_MONID_AUTH || join(homedir(), ".agentcut", "monid-auth.json");
}

function base64Url(bytes: Buffer) {
  return bytes.toString("base64url");
}

function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

function safeCompare(a: string, b: string) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function sanitizeText(value: unknown, maxLen = 240): string {
  const raw = typeof value === "string" ? value : "";
  return raw.replace(/[\r\n\t]+/g, " ").replace(/[<>]/g, "").trim().slice(0, maxLen);
}

function assertEndpointUrl(raw: unknown, label: string, allowLoopback: boolean): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new MonidAuthError("discovery_failed", `Monid OAuth discovery is missing ${label}.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new MonidAuthError("discovery_failed", `Monid OAuth discovery returned an invalid ${label}.`);
  }
  const loopback =
    allowLoopback &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if ((parsed.protocol !== "https:" && !loopback) || parsed.username || parsed.password) {
    throw new MonidAuthError("discovery_failed", `Monid OAuth ${label} must use HTTPS.`);
  }
  return parsed.href;
}

function assertLoopbackRedirectUri(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new MonidAuthError("oauth_failed", "Invalid local OAuth callback URL.");
  }
  if (
    parsed.protocol !== "http:" ||
    (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") ||
    parsed.username ||
    parsed.password
  ) {
    throw new MonidAuthError("oauth_failed", "Local OAuth callback must bind to loopback only.");
  }
  return parsed.href;
}

export function renderOAuthCallbackHtml(result: MonidCallbackResult): string {
  const escapeHtml = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  const title = escapeHtml(result.title);
  const message = escapeHtml(result.message);
  const accent = result.ok ? "#16a34a" : "#dc2626";
  const closeScript = result.ok
    ? `<script>setTimeout(function(){try{window.close();}catch(e){}},1200);</script>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>${title} — Agentcut</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#09090b;color:#fafafa;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;}
    .card{max-width:420px;width:100%;border:1px solid #27272a;border-radius:12px;padding:24px;background:#111113;box-shadow:0 12px 32px rgba(0,0,0,.4);}
    .dot{width:10px;height:10px;border-radius:999px;background:${accent};display:inline-block;margin-right:8px;}
    h1{font-size:18px;margin:0 0 8px;display:flex;align-items:center;}
    p{font-size:14px;line-height:1.5;color:#a1a1aa;margin:0;}
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>${title}</h1>
    <p>${message}</p>
  </div>
  ${closeScript}
</body>
</html>`;
}

export class MonidAuthManager {
  private readonly mcpUrl: string;
  private readonly getRedirectUri: () => string;
  private readonly storagePath: () => string;
  private readonly fetchFn: typeof fetch;
  private readonly openBrowser: (url: string) => Promise<void> | void;
  private readonly now: () => number;
  private readonly onStatusChange?: (status: MonidAuthStatus) => void;
  private readonly allowLoopback: boolean;

  private discoveryCache: MonidDiscovery | null = null;
  private pending = new Map<string, PendingAttempt>();
  private refreshInFlight: Promise<string> | null = null;
  private connectionGeneration = 0;

  private assertCurrentConnection(generation: number) {
    if (generation !== this.connectionGeneration) {
      throw new MonidAuthError("oauth_cancelled", "This connection operation was cancelled. Try connecting again.");
    }
  }
  private lastError: string | null = null;

  constructor(options: MonidAuthOptions) {
    this.mcpUrl = (options.mcpUrl ?? MONID_MCP_URL).replace(/\/+$/, "");
    this.getRedirectUri = options.getRedirectUri;
    this.storagePath = options.storagePath ?? defaultAuthPath;
    this.fetchFn = options.fetchFn ?? fetch;
    this.openBrowser = options.openBrowser ?? ((url) => openWebUrl(url));
    this.now = options.now ?? (() => Date.now());
    this.onStatusChange = options.onStatusChange;
    this.allowLoopback = options.allowLoopbackEndpoints === true;
  }

  private readFile(): StoredAuthFile {
    try {
      const parsed = JSON.parse(readFileSync(this.storagePath(), "utf8")) as Partial<StoredAuthFile>;
      if (parsed && parsed.version === 1) {
        return {
          version: 1,
          client: parsed.client,
          tokens: parsed.tokens,
          workspaceId: typeof parsed.workspaceId === "string" ? parsed.workspaceId : null,
          workspaceLabel: typeof parsed.workspaceLabel === "string" ? parsed.workspaceLabel : null,
          reconnectRequired: Boolean(parsed.reconnectRequired),
          updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
        };
      }
    } catch {
      /* Missing or unreadable file starts disconnected. */
    }
    return { version: 1, updatedAt: 0 };
  }

  private writeFile(data: StoredAuthFile) {
    const file = this.storagePath();
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(temp, file);
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows uses the user's directory ACL. */
    }
  }

  private deleteFile() {
    try {
      rmSync(this.storagePath(), { force: true });
    } catch {
      /* Ignore if already absent. */
    }
  }

  private prunePending() {
    const t = this.now();
    for (const [id, attempt] of this.pending) {
      if (attempt.expiresAt <= t) this.pending.delete(id);
    }
  }

  private emitStatus() {
    this.onStatusChange?.(this.status());
  }

  /** Safe public status for UI and MCP tools. Never returns credentials or secrets. */
  status(): MonidAuthStatus {
    this.prunePending();
    const file = this.readFile();
    const tokens = file.tokens;
    const hasAccess = Boolean(tokens?.accessToken);
    const expiredWithoutRefresh =
      hasAccess &&
      tokens!.expiresAt !== null &&
      tokens!.expiresAt <= this.now() &&
      !tokens!.refreshToken;
    const reconnectRequired = Boolean(file.reconnectRequired || expiredWithoutRefresh);
    const connected = hasAccess && !reconnectRequired;
    return {
      connected,
      connecting: this.pending.size > 0,
      reconnectRequired,
      expiresAt: connected ? (tokens?.expiresAt ?? null) : null,
      workspaceLabel: connected ? (file.workspaceLabel ?? null) : null,
      lastError: this.lastError,
      signupUrl: MONID_SIGNUP_URL,
    };
  }

  getWorkspaceId(): string | null {
    return this.readFile().workspaceId ?? null;
  }

  setWorkspaceInfo(workspaceId: string | null, workspaceLabel: string | null) {
    const file = this.readFile();
    if (!file.tokens) return;
    if (file.workspaceId === workspaceId && file.workspaceLabel === workspaceLabel) return;
    file.workspaceId = workspaceId;
    file.workspaceLabel = workspaceLabel;
    file.updatedAt = this.now();
    this.writeFile(file);
    this.emitStatus();
  }

  /** Discover RFC 9728 protected-resource metadata and RFC 8414 authorization-server metadata. */
  async discover(force = false): Promise<MonidDiscovery> {
    if (!force && this.discoveryCache && this.now() - this.discoveryCache.fetchedAt < METADATA_TTL_MS) {
      return this.discoveryCache;
    }
    const base = new URL(this.mcpUrl);
    const origin = base.origin;
    const path = base.pathname.replace(/\/+$/, "");

    const prmUrls = [
      `${origin}/.well-known/oauth-protected-resource${path}`,
      `${origin}/.well-known/oauth-protected-resource`,
    ];
    let prm: MonidProtectedResourceMetadata | null = null;
    for (const url of prmUrls) {
      const response = await this.fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      }).catch(() => null);
      if (!response?.ok) continue;
      const body = (await response.json().catch(() => null)) as Partial<MonidProtectedResourceMetadata> | null;
      if (body && typeof body.resource === "string" && Array.isArray(body.authorization_servers) && body.authorization_servers.length > 0) {
        prm = body as MonidProtectedResourceMetadata;
        break;
      }
    }
    if (!prm) {
      throw new MonidAuthError("discovery_failed", "Could not discover Monid OAuth configuration.");
    }

    const resource = assertEndpointUrl(prm.resource, "resource", this.allowLoopback);
    const authServerOrigin = new URL(assertEndpointUrl(prm.authorization_servers[0], "authorization server", this.allowLoopback)).origin;

    const asmUrls = [
      `${origin}/.well-known/oauth-authorization-server`,
      `${authServerOrigin}/.well-known/oauth-authorization-server`,
      `${authServerOrigin}/.well-known/openid-configuration`,
    ];
    let asm: MonidAuthorizationServerMetadata | null = null;
    for (const url of asmUrls) {
      const response = await this.fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      }).catch(() => null);
      if (!response?.ok) continue;
      const body = (await response.json().catch(() => null)) as Partial<MonidAuthorizationServerMetadata> | null;
      if (body && typeof body.issuer === "string" && typeof body.authorization_endpoint === "string" && typeof body.token_endpoint === "string") {
        asm = body as MonidAuthorizationServerMetadata;
        break;
      }
    }
    if (!asm) {
      throw new MonidAuthError("discovery_failed", "Could not discover Monid authorization server metadata.");
    }

    const issuer = assertEndpointUrl(asm.issuer, "issuer", this.allowLoopback).replace(/\/+$/, "");
    const authorization_endpoint = assertEndpointUrl(asm.authorization_endpoint, "authorization_endpoint", this.allowLoopback);
    const token_endpoint = assertEndpointUrl(asm.token_endpoint, "token_endpoint", this.allowLoopback);
    const revocation_endpoint = asm.revocation_endpoint
      ? assertEndpointUrl(asm.revocation_endpoint, "revocation_endpoint", this.allowLoopback)
      : undefined;
    const registration_endpoint = asm.registration_endpoint
      ? assertEndpointUrl(asm.registration_endpoint, "registration_endpoint", this.allowLoopback)
      : undefined;

    if (asm.code_challenge_methods_supported && !asm.code_challenge_methods_supported.includes("S256")) {
      throw new MonidAuthError("discovery_failed", "Monid authorization server does not advertise PKCE S256.");
    }

    const discovery: MonidDiscovery = {
      resource,
      metadata: {
        ...asm,
        issuer,
        authorization_endpoint,
        token_endpoint,
        revocation_endpoint,
        registration_endpoint,
      },
      fetchedAt: this.now(),
    };
    this.discoveryCache = discovery;
    return discovery;
  }

  private async ensureClient(discovery: MonidDiscovery, redirectUri: string, generation: number): Promise<StoredClient> {
    const envClientId = process.env.AGENTCUT_MONID_CLIENT_ID?.trim();
    if (envClientId) {
      return {
        clientId: envClientId,
        clientSecret: process.env.AGENTCUT_MONID_CLIENT_SECRET?.trim() || undefined,
        redirectUri,
        issuer: discovery.metadata.issuer,
        issuedAt: this.now(),
      };
    }

    const file = this.readFile();
    if (
      file.client &&
      file.client.clientId &&
      file.client.issuer === discovery.metadata.issuer &&
      file.client.redirectUri === redirectUri
    ) {
      return file.client;
    }

    const registrationEndpoint = discovery.metadata.registration_endpoint;
    if (!registrationEndpoint) {
      throw new MonidAuthError(
        "discovery_failed",
        "Monid does not advertise dynamic client registration and no client ID is configured.",
      );
    }

    const response = await this.fetchFn(registrationEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        client_name: "Agentcut",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: MONID_SCOPES,
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });

    if (!response.ok) {
      debugLog(`monid: client registration failed (${response.status})`);
      throw new MonidAuthError("oauth_failed", `Could not register Agentcut with Monid (${response.status}).`);
    }
    const registered = (await response.json()) as {
      client_id?: unknown;
      client_secret?: unknown;
    };
    if (typeof registered.client_id !== "string" || !registered.client_id.trim()) {
      throw new MonidAuthError("oauth_failed", "Monid client registration returned no client_id.");
    }

    const client: StoredClient = {
      clientId: registered.client_id,
      ...(typeof registered.client_secret === "string" && registered.client_secret
        ? { clientSecret: registered.client_secret }
        : {}),
      redirectUri,
      issuer: discovery.metadata.issuer,
      issuedAt: this.now(),
    };
    this.assertCurrentConnection(generation);
    this.writeFile({
      ...file,
      version: 1,
      client,
      updatedAt: this.now(),
    });
    return client;
  }

  /** Begin browser-based OAuth Authorization Code + PKCE S256 flow. */
  async startConnect(options: { openBrowser?: boolean } = {}): Promise<{
    attemptId: string;
    expiresAt: number;
    authorizationUrl: string;
    status: MonidAuthStatus;
  }> {
    const generation = ++this.connectionGeneration;
    this.pending.clear();
    this.prunePending();
    this.lastError = null;
    const redirectUri = assertLoopbackRedirectUri(this.getRedirectUri());
    const discovery = await this.discover();
    this.assertCurrentConnection(generation);
    const client = await this.ensureClient(discovery, redirectUri, generation);
    this.assertCurrentConnection(generation);

    const state = base64Url(randomBytes(32));
    const codeVerifier = base64Url(randomBytes(32));
    const codeChallenge = pkceChallenge(codeVerifier);
    const createdAt = this.now();
    const expiresAt = createdAt + ATTEMPT_TTL_MS;
    const attempt: PendingAttempt = {
      id: randomUUID(),
      state,
      codeVerifier,
      redirectUri,
      discovery,
      client,
      createdAt,
      expiresAt,
    };

    // Keep only the newest active attempt so old tabs cannot race a fresh Connect click.
    this.pending.clear();
    this.pending.set(attempt.id, attempt);

    const authUrl = new URL(discovery.metadata.authorization_endpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", MONID_SCOPES);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("resource", discovery.resource);

    this.emitStatus();
    if (options.openBrowser !== false) {
      try {
        await this.openBrowser(authUrl.href);
      } catch (error) {
        this.pending.delete(attempt.id);
        this.lastError = "Could not open your browser to connect Monid.";
        this.emitStatus();
        debugLog(`monid: failed to open browser (${error instanceof Error ? error.message : String(error)})`);
        throw new MonidAuthError("oauth_failed", this.lastError);
      }
    }

    return { attemptId: attempt.id, expiresAt, authorizationUrl: authUrl.href, status: this.status() };
  }

  /** Cancel an in-flight OAuth attempt without leaving a false connected state. */
  cancelConnect(): MonidAuthStatus {
    this.connectionGeneration += 1;
    this.pending.clear();
    this.lastError = null;
    this.emitStatus();
    return this.status();
  }

  /** Handle GET /studio/monid/callback?code=...&state=... from loopback only. */
  async handleCallback(callbackUrl: URL): Promise<MonidCallbackResult> {
    const generation = this.connectionGeneration;
    const state = callbackUrl.searchParams.get("state");
    const code = callbackUrl.searchParams.get("code");
    const oauthError = callbackUrl.searchParams.get("error");
    const oauthErrorDesc = callbackUrl.searchParams.get("error_description");
    const iss = callbackUrl.searchParams.get("iss");

    if (!state || state.length > 512) {
      return {
        ok: false,
        status: 400,
        code: "oauth_invalid_state",
        title: "Invalid sign-in request",
        message: "This sign-in link is missing a valid state parameter. Start Connect Monid again in Agentcut.",
      };
    }

    let matched: PendingAttempt | null = null;
    for (const attempt of this.pending.values()) {
      if (safeCompare(attempt.state, state)) {
        matched = attempt;
        break;
      }
    }

    if (!matched) {
      return {
        ok: false,
        status: 400,
        code: "oauth_invalid_state",
        title: "Sign-in expired or cancelled",
        message: "This sign-in attempt is no longer active or its state did not match. Return to Agentcut and click Connect Monid again.",
      };
    }

    // Consume the attempt immediately so the callback cannot be replayed.
    this.pending.delete(matched.id);

    if (matched.expiresAt <= this.now()) {
      this.lastError = "Monid sign-in timed out. Try connecting again.";
      this.emitStatus();
      return {
        ok: false,
        status: 400,
        code: "oauth_expired",
        title: "Sign-in timed out",
        message: "This Monid sign-in attempt expired. Return to Agentcut and click Connect Monid again.",
      };
    }

    if (iss !== null && iss.replace(/\/+$/, "") !== matched.discovery.metadata.issuer) {
      this.lastError = "Monid sign-in response issuer did not match.";
      this.emitStatus();
      return {
        ok: false,
        status: 400,
        code: "oauth_invalid_state",
        title: "Sign-in verification failed",
        message: "The authorization server issuer did not match Monid. Return to Agentcut and try again.",
      };
    }

    if (oauthError) {
      const cancelled = oauthError === "access_denied";
      const detail = sanitizeText(oauthErrorDesc);
      this.lastError = cancelled
        ? "Monid connection was cancelled."
        : detail
          ? `Monid sign-in failed: ${detail}`
          : "Monid sign-in did not complete.";
      this.emitStatus();
      return {
        ok: false,
        status: 400,
        code: cancelled ? "oauth_cancelled" : "oauth_failed",
        title: cancelled ? "Connection cancelled" : "Connection failed",
        message: cancelled
          ? "You cancelled Monid sign-in. You can return to Agentcut and connect anytime."
          : `${this.lastError} Return to Agentcut and try again.`,
      };
    }

    if (!code || code.length > 4096) {
      this.lastError = "Monid did not return an authorization code.";
      this.emitStatus();
      return {
        ok: false,
        status: 400,
        code: "oauth_failed",
        title: "Connection failed",
        message: "Monid did not return an authorization code. Return to Agentcut and try again.",
      };
    }

    try {
      const params = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: matched.redirectUri,
        client_id: matched.client.clientId,
        code_verifier: matched.codeVerifier,
        resource: matched.discovery.resource,
      });
      if (matched.client.clientSecret) {
        params.set("client_secret", matched.client.clientSecret);
      }

      const response = await this.fetchFn(matched.discovery.metadata.token_endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: params.toString(),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });

      const body = (await response.json().catch(() => ({}))) as {
        access_token?: unknown;
        refresh_token?: unknown;
        token_type?: unknown;
        scope?: unknown;
        expires_in?: unknown;
        error?: unknown;
        error_description?: unknown;
      };

      this.assertCurrentConnection(generation);
      if (!response.ok || typeof body.access_token !== "string" || !body.access_token) {
        debugLog(`monid: token exchange failed (${response.status} ${sanitizeText(body.error, 60)})`);
        this.lastError = "Could not complete Monid sign-in. Please try again.";
        this.emitStatus();
        return {
          ok: false,
          status: 400,
          code: "oauth_failed",
          title: "Connection failed",
          message: "Could not complete Monid token exchange. Return to Agentcut and click Connect Monid to retry.",
        };
      }

      const expiresIn = typeof body.expires_in === "number" && Number.isFinite(body.expires_in) && body.expires_in > 0
        ? body.expires_in
        : null;
      const tokens: StoredTokens = {
        accessToken: body.access_token,
        ...(typeof body.refresh_token === "string" && body.refresh_token ? { refreshToken: body.refresh_token } : {}),
        tokenType: typeof body.token_type === "string" && body.token_type ? body.token_type : "Bearer",
        ...(typeof body.scope === "string" && body.scope ? { scope: body.scope } : {}),
        expiresAt: expiresIn !== null ? this.now() + expiresIn * 1000 : null,
        issuer: matched.discovery.metadata.issuer,
        resource: matched.discovery.resource,
      };
      this.writeFile({
        version: 1,
        client: matched.client,
        tokens,
        workspaceId: null,
        workspaceLabel: null,
        reconnectRequired: false,
        updatedAt: this.now(),
      });
      this.lastError = null;
      this.emitStatus();
      debugLog("monid: connected via OAuth");
      return {
        ok: true,
        status: 200,
        title: "Connected to Monid",
        message: "Monid is connected to Agentcut. You can close this tab and return to Style Spy.",
      };
    } catch (error) {
      if (generation !== this.connectionGeneration) {
        return { ok: false, status: 400, code: "oauth_cancelled", title: "Connection cancelled", message: "This connection attempt is no longer active." };
      }
      debugLog(`monid: callback error (${error instanceof Error ? error.message : String(error)})`);
      this.lastError = "Could not finish connecting to Monid. Check your internet connection and try again.";
      this.emitStatus();
      return {
        ok: false,
        status: 500,
        code: "oauth_failed",
        title: "Connection error",
        message: "A network error interrupted Monid sign-in. Return to Agentcut and try again.",
      };
    }
  }

  /**
   * Return a valid access token, proactively refreshing before expiry and coordinating
   * concurrent refreshes safely (including refresh-token rotation).
   */
  async getValidAccessToken(options: { forceRefresh?: boolean; failedToken?: string } = {}): Promise<string> {
    const file = this.readFile();
    const tokens = file.tokens;
    if (!tokens?.accessToken) {
      throw new MonidAuthError(
        file.reconnectRequired ? "reconnect_required" : "not_connected",
        file.reconnectRequired
          ? "Your Monid session expired. Reconnect Monid to continue."
          : "Connect Monid in Style Spy to search TikTok videos.",
      );
    }

    // If a concurrent caller already rotated the token after this caller got a 401, use the fresh token.
    if (options.forceRefresh && options.failedToken && tokens.accessToken !== options.failedToken) {
      if (tokens.expiresAt === null || tokens.expiresAt - EXPIRY_SKEW_MS > this.now()) {
        return tokens.accessToken;
      }
    }

    const needsRefresh =
      options.forceRefresh === true ||
      (tokens.expiresAt !== null && tokens.expiresAt - EXPIRY_SKEW_MS <= this.now());

    if (!needsRefresh) return tokens.accessToken;

    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = this.performRefresh(tokens.accessToken).finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async performRefresh(previousAccessToken: string): Promise<string> {
    const generation = this.connectionGeneration;
    const file = this.readFile();
    const tokens = file.tokens;
    const client = file.client;
    if (!tokens || !client) {
      this.markReconnectRequired("Your Monid session is no longer active. Reconnect Monid.");
      throw new MonidAuthError("reconnect_required", this.lastError!);
    }
    if (tokens.accessToken !== previousAccessToken && (tokens.expiresAt === null || tokens.expiresAt - EXPIRY_SKEW_MS > this.now())) {
      return tokens.accessToken;
    }
    if (!tokens.refreshToken) {
      this.markReconnectRequired("Your Monid session expired. Reconnect Monid to continue.");
      throw new MonidAuthError("reconnect_required", this.lastError!);
    }

    const discovery = await this.discover();
    if (discovery.metadata.issuer !== tokens.issuer || discovery.metadata.issuer !== client.issuer) {
      this.markReconnectRequired("Monid authorization server changed. Reconnect Monid.");
      throw new MonidAuthError("reconnect_required", this.lastError!);
    }

    const params = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
      client_id: client.clientId,
      resource: tokens.resource,
    });
    if (client.clientSecret) {
      params.set("client_secret", client.clientSecret);
    }

    let response: Response;
    try {
      response = await this.fetchFn(discovery.metadata.token_endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: params.toString(),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch (error) {
      debugLog(`monid: token refresh network error (${error instanceof Error ? error.message : String(error)})`);
      throw new MonidAuthError("oauth_failed", "Could not reach Monid to refresh your session. Try again.");
    }

    const body = (await response.json().catch(() => ({}))) as {
      access_token?: unknown;
      refresh_token?: unknown;
      token_type?: unknown;
      scope?: unknown;
      expires_in?: unknown;
      error?: unknown;
    };

    this.assertCurrentConnection(generation);
    if (!response.ok || typeof body.access_token !== "string" || !body.access_token) {
      const errorCode = typeof body.error === "string" ? body.error : "";
      debugLog(`monid: token refresh rejected (${response.status} ${sanitizeText(errorCode, 60)})`);
      if (
        response.status === 400 ||
        response.status === 401 ||
        errorCode === "invalid_grant" ||
        errorCode === "invalid_token" ||
        errorCode === "invalid_client" ||
        errorCode === "unauthorized_client"
      ) {
        const dropClient = errorCode === "invalid_client" || errorCode === "unauthorized_client";
        this.markReconnectRequired("Your Monid session expired or was revoked. Reconnect Monid to continue.", dropClient);
        throw new MonidAuthError("reconnect_required", this.lastError!);
      }
      throw new MonidAuthError("oauth_failed", `Monid session refresh failed (${response.status}). Try again.`);
    }

    const expiresIn = typeof body.expires_in === "number" && Number.isFinite(body.expires_in) && body.expires_in > 0
      ? body.expires_in
      : null;

    const updatedTokens: StoredTokens = {
      ...tokens,
      accessToken: body.access_token,
      // Persist rotated refresh token when returned; otherwise keep the existing one.
      refreshToken:
        typeof body.refresh_token === "string" && body.refresh_token
          ? body.refresh_token
          : tokens.refreshToken,
      tokenType: typeof body.token_type === "string" && body.token_type ? body.token_type : tokens.tokenType,
      scope: typeof body.scope === "string" && body.scope ? body.scope : tokens.scope,
      expiresAt: expiresIn !== null ? this.now() + expiresIn * 1000 : null,
    };

    this.writeFile({
      ...file,
      version: 1,
      tokens: updatedTokens,
      reconnectRequired: false,
      updatedAt: this.now(),
    });
    this.lastError = null;
    this.emitStatus();
    debugLog("monid: refreshed OAuth access token");
    return updatedTokens.accessToken;
  }

  private markReconnectRequired(message: string, dropClient = false) {
    const file = this.readFile();
    this.writeFile({
      version: 1,
      ...(dropClient ? {} : { client: file.client }),
      reconnectRequired: true,
      updatedAt: this.now(),
    });
    this.lastError = message;
    this.emitStatus();
  }

  /** Delete local credentials and revoke tokens remotely when supported. */
  async disconnect(): Promise<{ disconnected: true; revokedRemotely: boolean; status: MonidAuthStatus }> {
    const generation = ++this.connectionGeneration;
    this.pending.clear();
    const file = this.readFile();
    const tokens = file.tokens;
    const client = file.client;
    this.deleteFile();
    this.lastError = null;
    this.emitStatus();
    let revokedRemotely = false;

    if (tokens && client) {
      try {
        const discovery = await this.discover();
        const endpoint = discovery.metadata.revocation_endpoint;
        if (endpoint) {
          const toRevoke: { token: string; hint: string }[] = [];
          if (tokens.refreshToken) toRevoke.push({ token: tokens.refreshToken, hint: "refresh_token" });
          if (tokens.accessToken) toRevoke.push({ token: tokens.accessToken, hint: "access_token" });
          for (const item of toRevoke) {
            const params = new URLSearchParams({
              token: item.token,
              token_type_hint: item.hint,
              client_id: client.clientId,
            });
            if (client.clientSecret) params.set("client_secret", client.clientSecret);
            const res = await this.fetchFn(endpoint, {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: params.toString(),
              signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
            }).catch(() => null);
            if (res?.ok) revokedRemotely = true;
          }
        }
      } catch {
        /* Local deletion must still succeed even if remote revocation fails. */
      }
    }

    // A new Connect may have completed while remote revocation was pending.
    if (generation === this.connectionGeneration) this.emitStatus();
    debugLog(`monid: disconnected (revokedRemotely=${revokedRemotely})`);
    return { disconnected: true, revokedRemotely, status: this.status() };
  }
}
