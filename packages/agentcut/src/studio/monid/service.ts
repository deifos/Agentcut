import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { debugLog } from "../../log.js";
import { PACKAGE_VERSION } from "../../config.js";
import { MONID_MCP_URL, MonidAuthError, type MonidAuthManager } from "./auth.js";

export const MONID_PROVIDER = "sft";
export const MONID_TIKTOK_SEARCH_ENDPOINT = "/free/tiktok/search";
export const MONID_TIKTOK_PROFILE_ENDPOINT = "/free/tiktok/profile";

const ALLOWED_ENDPOINTS = new Set([
  `${MONID_PROVIDER}:${MONID_TIKTOK_SEARCH_ENDPOINT}`,
  `${MONID_PROVIDER}:${MONID_TIKTOK_PROFILE_ENDPOINT}`,
]);

const SEARCH_CACHE_TTL_MS = 5 * 60_000;
const PROFILE_CACHE_TTL_MS = 15 * 60_000;
const PROFILE_UNAVAILABLE_TTL_MS = 2 * 60_000;
const MAX_SEARCH_CACHE = 50;
const MAX_PROFILE_CACHE = 500;
const PROFILE_CONCURRENCY = 3;
const DEFAULT_RUN_TIMEOUT_MS = 45_000;
const DEFAULT_SEARCH_TIMEOUT_MS = 100_000;
const DEFAULT_POLL_INTERVALS_MS = [750, 1250, 2000, 2500];

/** Bound even connection/setup waits; cancellation must prevent subsequent paid/quota calls. */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(new MonidServiceError("cancelled", "Search was cancelled locally."));
    };
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) {
      signal.removeEventListener("abort", abort);
      abort();
    }
  });
}

export const VIRAL_SORT_OPTIONS = ["relevance", "most-liked", "date-posted"] as const;
export type ViralSortBy = (typeof VIRAL_SORT_OPTIONS)[number];

export const VIRAL_TIME_WINDOWS = [
  "any",
  "yesterday",
  "this-week",
  "this-month",
  "last-3-months",
  "last-6-months",
] as const;
export type ViralPostedWithin = (typeof VIRAL_TIME_WINDOWS)[number];

export const viralSearchInput = z.object({
  query: z.string().trim().min(1, "Enter a topic or keyword to search.").max(200),
  sortBy: z.enum(VIRAL_SORT_OPTIONS).default("most-liked"),
  postedWithin: z.enum(VIRAL_TIME_WINDOWS).default("any"),
  minViews: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
  maxFollowers: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
  limit: z.number().int().min(1).max(20).default(20),
});

export type ViralSearchParams = z.infer<typeof viralSearchInput>;

export type MonidServiceErrorCode =
  | "not_connected"
  | "reconnect_required"
  | "endpoint_disallowed"
  | "paid_endpoint_refused"
  | "schema_mismatch"
  | "quota_exceeded"
  | "not_found"
  | "blocked"
  | "provider_error"
  | "endpoint_unavailable"
  | "timeout"
  | "cancelled"
  | "network";

export class MonidServiceError extends Error {
  constructor(
    readonly code: MonidServiceErrorCode,
    message: string,
    readonly details?: { retryAfterSeconds?: number | null; httpStatus?: number | null },
  ) {
    super(message);
    this.name = "MonidServiceError";
  }
}

export interface ViralCreatorProfile {
  handle: string;
  displayName: string | null;
  bio: string | null;
  followers: number | null;
  following: number | null;
  posts: number | null;
  likes: number | null;
  verified: boolean | null;
  isPrivate: boolean | null;
  avatarUrl: string | null;
  url: string | null;
}

export interface ViralVideoItem {
  id: string;
  embedId: string | null;
  url: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorVerified: boolean | null;
  /** Current creator follower count from profile lookup, or null when unknown/unavailable. */
  currentFollowers: number | null;
  profileStatus: "loaded" | "unavailable" | "skipped" | "quota_limited";
  caption: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  durationSeconds: number | null;
  postedAt: string | null;
  thumbnailUrl: string | null;
}

export interface ViralSearchResult {
  query: string;
  filters: {
    sortBy: ViralSortBy;
    postedWithin: ViralPostedWithin;
    minViews: number | null;
    maxFollowers: number | null;
    limit: number;
  };
  fetchedCandidates: number;
  afterViewsFilter: number;
  matchedCount: number;
  profilesFetched: number;
  profilesUnavailable: number;
  excludedUnknownFollowers: number;
  partial: boolean;
  warnings: string[];
  cachedSearch: boolean;
  searchedAt: string;
  items: ViralVideoItem[];
}

export interface MonidMcpToolDef {
  name: string;
  inputSchema?: Record<string, unknown>;
}

export interface MonidMcpToolResponse {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
}

/** Minimal MCP transport contract so tests can mock Monid MCP responses cleanly. */
export interface MonidMcpClient {
  listTools(): Promise<{ tools: MonidMcpToolDef[] }>;
  callTool(
    params: { name: string; arguments: Record<string, unknown> },
    options?: { signal?: AbortSignal },
  ): Promise<MonidMcpToolResponse>;
  close(): Promise<void>;
}

export interface MonidServiceOptions {
  auth: MonidAuthManager;
  mcpUrl?: string;
  /** Optional custom MCP client factory (for unit tests). */
  createClient?: () => Promise<MonidMcpClient>;
  fetchFn?: typeof fetch;
  now?: () => number;
  pollIntervalsMs?: number[];
  runTimeoutMs?: number;
}

interface RawSearchCandidate {
  id: string;
  embedId: string | null;
  url: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  caption: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  durationSeconds: number | null;
  postedAt: string | null;
  thumbnailUrl: string | null;
}

interface CachedEntry<T> {
  value: T;
  expiresAt: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function finiteNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function cleanString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanHandle(value: unknown): string | null {
  const s = cleanString(value);
  if (!s) return null;
  return s.replace(/^@+/, "").trim() || null;
}

function safeHttpsUrl(value: unknown): string | null {
  const s = cleanString(value);
  if (!s) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function normalizeTikTokUrl(rawUrl: unknown, id: string | null, handle: string | null): string | null {
  const direct = safeHttpsUrl(rawUrl);
  if (direct) {
    try {
      const parsed = new URL(direct);
      if (parsed.hostname === "tiktok.com" || parsed.hostname.endsWith(".tiktok.com")) {
        return parsed.href;
      }
    } catch {
      /* Fall through */
    }
  }
  if (id && /^\d+$/.test(id)) {
    const userSegment = handle ? `@${encodeURIComponent(handle)}` : "@tiktok";
    return `https://www.tiktok.com/${userSegment}/video/${id}`;
  }
  return null;
}

export function extractTikTokVideoId(rawId: string | null, url: string): string | null {
  if (rawId && /^\d{6,25}$/.test(rawId)) return rawId;
  const match = /\/(?:video|photo)\/(\d{6,25})(?:[/?#]|$)/.exec(url);
  return match ? match[1] : null;
}

function normalizeIsoDate(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const s = cleanString(value);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function extractMcpPayload(response: MonidMcpToolResponse): unknown {
  if (response.structuredContent !== undefined) return response.structuredContent;
  const textBlocks = (response.content ?? [])
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text!)
    .join("\n")
    .trim();
  if (!textBlocks) return null;
  try {
    return JSON.parse(textBlocks);
  } catch {
    return { message: textBlocks };
  }
}

/**
 * Strictly confirms an inspected Monid endpoint costs exactly $0 USD with no hidden flat or metered fees.
 */
export function assertZeroPrice(inspected: Record<string, unknown>, endpoint: string) {
  const deprecation = asRecord(inspected.deprecation);
  if (deprecation.retired === true || inspected.errorCode === "ENDPOINT_RETIRED") {
    throw new MonidServiceError(
      "endpoint_unavailable",
      `Monid endpoint ${endpoint} has been retired.`,
    );
  }

  const price = asRecord(inspected.price);
  const amount = asRecord(price.amount);
  const amountValue = amount.value;
  if (typeof amountValue !== "number" || !Number.isFinite(amountValue) || amountValue !== 0) {
    throw new MonidServiceError(
      "paid_endpoint_refused",
      `Refused to run ${endpoint}: endpoint price is not confirmed to be $0.`,
    );
  }

  // Reject any additional flat, per-unit, metered, or tiered charges.
  for (const field of ["flatFee", "unitPrice", "perResult", "perItem", "perUnit", "base", "minimum"]) {
    const sub = price[field];
    if (sub === undefined || sub === null) continue;
    const num = typeof sub === "number" ? sub : asRecord(sub).value;
    if (typeof num !== "number" || !Number.isFinite(num) || num !== 0) {
      throw new MonidServiceError(
        "paid_endpoint_refused",
        `Refused to run ${endpoint}: endpoint carries a nonzero ${field} charge.`,
      );
    }
  }

  if (Array.isArray(price.tiers)) {
    for (const tier of price.tiers) {
      const t = asRecord(tier);
      const val = typeof t.price === "number" ? t.price : asRecord(t.amount).value ?? asRecord(t.price).value;
      if (typeof val !== "number" || val !== 0) {
        throw new MonidServiceError(
          "paid_endpoint_refused",
          `Refused to run ${endpoint}: endpoint has nonzero tiered pricing.`,
        );
      }
    }
  }

  const priceType = typeof price.type === "string" ? price.type.toUpperCase() : "";
  if (priceType && !["PER_CALL", "FIXED", "FREE"].includes(priceType)) {
    throw new MonidServiceError(
      "paid_endpoint_refused",
      `Refused to run ${endpoint}: unsupported pricing model "${priceType}".`,
    );
  }
}

/** Validate our request body against the schema returned by monid_inspect when present. */
export function validateBodyAgainstInspectedSchema(
  endpoint: string,
  body: Record<string, unknown>,
  inspected: Record<string, unknown>,
) {
  const input = asRecord(inspected.input);
  const bodySchema = asRecord(input.body ?? input.schema ?? inspected.inputSchema);
  const properties = asRecord(bodySchema.properties);
  if (!Object.keys(properties).length) return;

  if (Array.isArray(bodySchema.required)) {
    for (const reqField of bodySchema.required) {
      if (typeof reqField === "string" && (body[reqField] === undefined || body[reqField] === null || body[reqField] === "")) {
        throw new MonidServiceError("schema_mismatch", `Monid endpoint ${endpoint} requires "${reqField}".`);
      }
    }
  }

  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    const prop = asRecord(properties[key]);
    if (!Object.keys(prop).length) continue;
    if (Array.isArray(prop.enum) && prop.enum.length > 0 && !prop.enum.includes(value)) {
      throw new MonidServiceError(
        "schema_mismatch",
        `Value "${String(value)}" for "${key}" is not supported by ${endpoint}.`,
      );
    }
    if (typeof value === "number") {
      if (typeof prop.minimum === "number" && value < prop.minimum) {
        throw new MonidServiceError("schema_mismatch", `"${key}" must be at least ${prop.minimum}.`);
      }
      if (typeof prop.maximum === "number" && value > prop.maximum) {
        throw new MonidServiceError("schema_mismatch", `"${key}" must be at most ${prop.maximum}.`);
      }
    }
  }
}

function normalizeSearchOutput(output: unknown): RawSearchCandidate[] {
  const obj = asRecord(output);
  const rawList = Array.isArray(output)
    ? output
    : Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.videos)
        ? obj.videos
        : Array.isArray(obj.results)
          ? obj.results
          : Array.isArray(obj.data)
            ? obj.data
            : Array.isArray(asRecord(obj.data).items)
              ? (asRecord(obj.data).items as unknown[])
              : [];

  const seen = new Set<string>();
  const out: RawSearchCandidate[] = [];

  for (const entry of rawList) {
    const item = asRecord(entry);
    const author = asRecord(item.author);
    const stats = asRecord(item.stats ?? item.statistics);
    const rawId = cleanString(item.id !== undefined && item.id !== null ? String(item.id) : null);
    const authorHandle = cleanHandle(author.handle ?? author.username ?? author.uniqueId ?? item.authorHandle);
    const url = normalizeTikTokUrl(item.url ?? item.videoUrl ?? item.shareUrl, rawId, authorHandle);
    if (!url) continue;

    const embedId = extractTikTokVideoId(rawId, url);
    const stableId = rawId ?? embedId ?? url;
    if (seen.has(stableId)) continue;
    seen.add(stableId);

    out.push({
      id: stableId,
      embedId,
      url,
      authorHandle,
      authorDisplayName: cleanString(author.displayName ?? author.nickname ?? author.name ?? item.authorDisplayName),
      caption: cleanString(item.text ?? item.caption ?? item.description ?? item.title) ?? "",
      views: finiteNumberOrNull(item.views ?? item.playCount ?? stats.views ?? stats.playCount),
      likes: finiteNumberOrNull(item.likes ?? item.diggCount ?? stats.likes ?? stats.diggCount),
      comments: finiteNumberOrNull(item.comments ?? item.commentCount ?? stats.comments ?? stats.commentCount),
      shares: finiteNumberOrNull(item.shares ?? item.shareCount ?? stats.shares ?? stats.shareCount),
      durationSeconds: finiteNumberOrNull(item.durationSeconds ?? item.duration),
      postedAt: normalizeIsoDate(item.postedAt ?? item.createTime ?? item.createdAt),
      thumbnailUrl: safeHttpsUrl(item.thumbnailUrl ?? item.cover ?? item.coverUrl),
    });

    if (out.length >= 20) break;
  }

  return out;
}

function normalizeProfileOutput(output: unknown, requestedHandle: string): ViralCreatorProfile {
  const root = asRecord(output);
  const data = Object.keys(asRecord(root.profile)).length
    ? asRecord(root.profile)
    : Object.keys(asRecord(root.data)).length
      ? asRecord(root.data)
      : root;
  const stats = asRecord(data.stats);
  const handle = cleanHandle(data.handle ?? data.username ?? data.uniqueId) ?? requestedHandle;
  return {
    handle,
    displayName: cleanString(data.displayName ?? data.nickname ?? data.name),
    bio: cleanString(data.bio ?? data.signature),
    followers: finiteNumberOrNull(data.followers ?? data.followerCount ?? stats.followers ?? stats.followerCount),
    following: finiteNumberOrNull(data.following ?? data.followingCount ?? stats.following ?? stats.followingCount),
    posts: finiteNumberOrNull(data.posts ?? data.videoCount ?? stats.posts ?? stats.videoCount),
    likes: finiteNumberOrNull(data.likes ?? data.heartCount ?? stats.likes ?? stats.heartCount),
    verified: typeof data.verified === "boolean" ? data.verified : null,
    isPrivate: typeof data.private === "boolean" ? data.private : typeof data.privateAccount === "boolean" ? data.privateAccount : null,
    avatarUrl: safeHttpsUrl(data.avatarUrl ?? data.avatar),
    url: safeHttpsUrl(data.url),
  };
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new MonidServiceError("cancelled", "Search was cancelled locally."));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new MonidServiceError("cancelled", "Search was cancelled locally."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function pruneCache<T>(map: Map<string, CachedEntry<T>>, maxSize: number, now: number) {
  for (const [key, entry] of map) {
    if (entry.expiresAt <= now) map.delete(key);
  }
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function parseRetryAfter(payload: Record<string, unknown>): number | null {
  const direct = payload.retryAfter ?? payload.retryAfterSeconds ?? payload.retry_after;
  if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) return direct;
  const msg = typeof payload.message === "string" ? payload.message : "";
  const match = /retry[- ]after[:\s]+(\d+)/i.exec(msg);
  return match ? Number(match[1]) : null;
}

function classifyMonidError(payload: Record<string, unknown>, fallback: string): MonidServiceError {
  const code = typeof payload.errorCode === "string" ? payload.errorCode.toUpperCase() : "";
  const httpStatus = typeof payload.code === "number" ? payload.code : typeof payload.status === "number" ? payload.status : null;
  const message = typeof payload.message === "string" && payload.message.trim() ? payload.message.trim() : fallback;

  if (code === "UNAUTHENTICATED" || httpStatus === 401) {
    return new MonidServiceError("reconnect_required", "Your Monid session expired. Reconnect Monid to continue.", { httpStatus: 401 });
  }
  if (code === "MAX_COST_EXCEEDED" || code === "WALLET_INSUFFICIENT_FUNDS" || httpStatus === 402) {
    return new MonidServiceError("paid_endpoint_refused", "Refused to run a paid Monid operation (free endpoints only).", { httpStatus });
  }
  if (code === "RATE_LIMITED" || code === "FREE_LOOKUPS_USED" || httpStatus === 429 || /rate limit|quota|too many requests/i.test(message)) {
    return new MonidServiceError(
      "quota_exceeded",
      "Monid free usage limit reached. Wait a bit before searching again.",
      { retryAfterSeconds: parseRetryAfter(payload), httpStatus: 429 },
    );
  }
  if (code === "ENDPOINT_RETIRED" || httpStatus === 410) {
    return new MonidServiceError("endpoint_unavailable", "This free TikTok endpoint is no longer available on Monid.", { httpStatus: 410 });
  }
  if (code === "NOT_FOUND" || httpStatus === 404) {
    return new MonidServiceError("not_found", message, { httpStatus: 404 });
  }
  return new MonidServiceError("provider_error", message, { httpStatus });
}

function assertAllowedEndpoint(provider: string, endpoint: string) {
  if (!ALLOWED_ENDPOINTS.has(`${provider}:${endpoint}`)) {
    throw new MonidServiceError(
      "endpoint_disallowed",
      `Endpoint ${provider}:${endpoint} is not allowed by Agentcut.`,
    );
  }
}

export class MonidViralService {
  private readonly auth: MonidAuthManager;
  private readonly mcpUrl: string;
  private readonly createClientOverride?: () => Promise<MonidMcpClient>;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly pollIntervalsMs: number[];
  private readonly runTimeoutMs: number;

  private clientPromise: Promise<MonidMcpClient> | null = null;
  private toolsCache: Map<string, MonidMcpToolDef> | null = null;
  private searchCache = new Map<string, CachedEntry<RawSearchCandidate[]>>();
  private profileCache = new Map<string, CachedEntry<ViralCreatorProfile | null>>();
  private activeSearches = new Map<string, AbortController>();

  constructor(options: MonidServiceOptions) {
    this.auth = options.auth;
    this.mcpUrl = (options.mcpUrl ?? MONID_MCP_URL).replace(/\/+$/, "");
    this.createClientOverride = options.createClient;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.pollIntervalsMs = options.pollIntervalsMs ?? DEFAULT_POLL_INTERVALS_MS;
    this.runTimeoutMs = options.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  }

  /** Clear MCP connection and caches (e.g. on disconnect or shutdown). */
  async resetConnection() {
    for (const controller of this.activeSearches.values()) controller.abort();
    this.activeSearches.clear();
    this.toolsCache = null;
    this.searchCache.clear();
    this.profileCache.clear();
    const pending = this.clientPromise;
    this.clientPromise = null;
    if (pending) {
      await pending.then((c) => c.close()).catch(() => undefined);
    }
  }

  cancelSearch(searchId: string): { cancelled: boolean; note: string } {
    const controller = this.activeSearches.get(searchId);
    if (!controller) return { cancelled: false, note: "No active search with that ID." };
    controller.abort();
    this.activeSearches.delete(searchId);
    return {
      cancelled: true,
      note: "Stopped local waiting and ignored stale results. Any in-flight remote run may still finish on Monid.",
    };
  }

  private async getClient(): Promise<MonidMcpClient> {
    if (this.clientPromise) return this.clientPromise;
    const connecting = (async () => {
      if (this.createClientOverride) return this.createClientOverride();
      // Ensure we have a valid access token before creating the MCP session.
      await this.auth.getValidAccessToken();

      const authFetch: typeof fetch = async (input, init) => {
        const token = await this.auth.getValidAccessToken();
        const headers = new Headers(init?.headers);
        headers.set("authorization", `Bearer ${token}`);
        // Let Monid resolve the workspace authorized by the OAuth session.
        // A membership list is not evidence of the active workspace.
        headers.delete("x-workspace-id");
        const first = await this.fetchFn(input, { ...init, headers });
        if (first.status !== 401) return first;

        // Access token rejected: refresh once via single-flight refresh and retry.
        const freshToken = await this.auth.getValidAccessToken({
          forceRefresh: true,
          failedToken: token,
        });
        const retryHeaders = new Headers(init?.headers);
        retryHeaders.set("authorization", `Bearer ${freshToken}`);
        retryHeaders.delete("x-workspace-id");
        return this.fetchFn(input, { ...init, headers: retryHeaders });
      };

      const transport = new StreamableHTTPClientTransport(new URL(this.mcpUrl), {
        fetch: authFetch,
      });
      const client = new Client(
        { name: "agentcut", version: PACKAGE_VERSION },
        { capabilities: {} },
      );
      await client.connect(transport);
      const wrapper: MonidMcpClient = {
        listTools: () => client.listTools() as Promise<{ tools: MonidMcpToolDef[] }>,
        callTool: (params, options) =>
          client.callTool(params, undefined, options?.signal ? { signal: options.signal } : undefined) as Promise<MonidMcpToolResponse>,
        close: async () => {
          await client.close().catch(() => undefined);
          await transport.close().catch(() => undefined);
        },
      };
      return wrapper;
    })();
    this.clientPromise = connecting.catch((error) => {
      this.clientPromise = null;
      this.toolsCache = null;
      throw error;
    });
    return this.clientPromise;
  }

  private async ensureTools(): Promise<Map<string, MonidMcpToolDef>> {
    if (this.toolsCache) return this.toolsCache;
    const client = await this.getClient();
    const { tools } = await client.listTools();
    const map = new Map<string, MonidMcpToolDef>();
    for (const tool of tools) map.set(tool.name, tool);
    this.toolsCache = map;
    return map;
  }

  private pickTool(tools: Map<string, MonidMcpToolDef>, candidates: string[]): MonidMcpToolDef {
    for (const name of candidates) {
      const found = tools.get(name);
      if (found) return found;
    }
    throw new MonidServiceError(
      "provider_error",
      `Monid MCP server did not expose expected tool (${candidates[0]}).`,
    );
  }

  private async callMcpJson(
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ payload: Record<string, unknown>; isError: boolean }> {
    if (signal?.aborted) {
      throw new MonidServiceError("cancelled", "Search was cancelled locally.");
    }
    try {
      const client = await abortable(this.getClient(), signal);
      if (signal?.aborted) throw new MonidServiceError("cancelled", "Search was cancelled locally.");
      const response = await abortable(client.callTool({ name: toolName, arguments: args }, { signal }), signal);
      const raw = extractMcpPayload(response);
      const payload = asRecord(raw);
      return { payload, isError: response.isError === true };
    } catch (error) {
      if (error instanceof MonidAuthError) {
        throw new MonidServiceError(
          error.code === "not_connected" ? "not_connected" : "reconnect_required",
          error.message,
        );
      }
      if (error instanceof MonidServiceError) throw error;
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new MonidServiceError("cancelled", "Search was cancelled locally.");
      }
      const message = error instanceof Error ? error.message : String(error);
      if (/401|unauthorized|unauthenticated/i.test(message)) {
        await this.resetConnection();
        throw new MonidServiceError("reconnect_required", "Your Monid session expired. Reconnect Monid to continue.");
      }
      if (/429|rate limit|quota/i.test(message)) {
        throw new MonidServiceError("quota_exceeded", "Monid free usage limit reached. Wait a bit before searching again.");
      }
      // Reset broken MCP session so the next attempt reconnects cleanly.
      await this.resetConnection();
      throw new MonidServiceError("network", `Could not reach Monid: ${message}`);
    }
  }

  /**
   * Execute one allowlisted read-only free Monid endpoint:
   * 1. Allowlist check
   * 2. Inspect schema & price
   * 3. Assert price === $0
   * 4. Validate request body against inspected schema
   * 5. Execute with maxCost: 0 and unique idempotency key (reused only on safe retries)
   * 6. Poll async runs to completion & inspect providerResponse.httpStatus even on COMPLETED
   */
  async runFreeEndpoint(
    endpoint: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    assertAllowedEndpoint(MONID_PROVIDER, endpoint);
    const tools = await abortable(this.ensureTools(), signal);

    const inspectTool = this.pickTool(tools, ["monid_inspect", "inspect"]);
    const runTool = this.pickTool(tools, ["monid_run", "run"]);
    const getRunTool = this.pickTool(tools, ["monid_get_run", "get_run"]);

    // 1. Inspect current schema and applicable pricing before execution.
    const inspectedRes = await this.callMcpJson(
      inspectTool.name,
      { provider: MONID_PROVIDER, endpoint },
      signal,
    );
    if (inspectedRes.isError || typeof inspectedRes.payload.errorCode === "string") {
      throw classifyMonidError(inspectedRes.payload, `Could not inspect ${endpoint}.`);
    }
    assertZeroPrice(inspectedRes.payload, endpoint);
    validateBodyAgainstInspectedSchema(endpoint, body, inspectedRes.payload);

    // 2. Build run arguments matching the server's run tool schema, always with maxCost: 0 and idempotency key.
    const runSchemaProps = asRecord(asRecord(runTool.inputSchema).properties);
    const idempotencyKey = `agentcut-${endpoint.replace(/[^a-z0-9]+/gi, "-")}-${randomUUID()}`;
    const runArgs: Record<string, unknown> = {
      provider: MONID_PROVIDER,
      endpoint,
      maxCost: 0,
    };
    if ("input" in runSchemaProps || !("body" in runSchemaProps)) {
      runArgs.input = { body };
    } else {
      runArgs.body = body;
    }
    if ("idempotency_key" in runSchemaProps && !("idempotencyKey" in runSchemaProps)) {
      runArgs.idempotency_key = idempotencyKey;
    } else {
      runArgs.idempotencyKey = idempotencyKey;
    }

    // 3. Execute with bounded retry (max 1 retry reusing the SAME idempotency key for transient errors / 409 in-use).
    let runPayload: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await this.callMcpJson(runTool.name, runArgs, signal);
      if (!res.isError && typeof res.payload.errorCode !== "string") {
        runPayload = res.payload;
        break;
      }
      const errCode = typeof res.payload.errorCode === "string" ? res.payload.errorCode.toUpperCase() : "";
      const status = typeof res.payload.code === "number" ? res.payload.code : null;
      const retryable =
        attempt === 0 &&
        (errCode === "IDEMPOTENCY_KEY_IN_USE" || status === 409 || (status !== null && status >= 500 && status !== 502));
      if (!retryable) {
        throw classifyMonidError(res.payload, `Monid request to ${endpoint} failed.`);
      }
      await sleep(800, signal);
    }

    if (!runPayload) {
      throw new MonidServiceError("provider_error", `Monid did not return a run result for ${endpoint}.`);
    }

    // 4. Poll async runs until terminal or timeout/cancel.
    const deadline = this.now() + this.runTimeoutMs;
    let pollIndex = 0;
    while (
      runPayload.status === "READY" ||
      runPayload.status === "RUNNING" ||
      runPayload.status === "STOPPING"
    ) {
      const runId = cleanString(runPayload.runId);
      if (!runId) {
        throw new MonidServiceError("provider_error", "Monid started an async run without returning a runId.");
      }
      if (this.now() >= deadline) {
        throw new MonidServiceError(
          "timeout",
          "Monid took too long to finish this search. Local waiting stopped; try again in a moment.",
        );
      }
      const delay = this.pollIntervalsMs[Math.min(pollIndex, this.pollIntervalsMs.length - 1)] ?? 2000;
      pollIndex += 1;
      await sleep(delay, signal);

      const polled = await this.callMcpJson(getRunTool.name, { runId }, signal);
      if (polled.isError || typeof polled.payload.errorCode === "string") {
        throw classifyMonidError(polled.payload, `Could not check run status for ${endpoint}.`);
      }
      runPayload = polled.payload;
    }

    // 5. Handle terminal run states and providerResponse.httpStatus even on COMPLETED.
    const status = typeof runPayload.status === "string" ? runPayload.status : "";
    if (status === "BLOCKED") {
      throw new MonidServiceError(
        "blocked",
        cleanString(runPayload.reason) ?? "This request was blocked by your Monid workspace controls.",
      );
    }
    if (status === "TIMED_OUT") {
      throw new MonidServiceError("timeout", "The TikTok search timed out on Monid. Please try again.");
    }
    if (status === "STOPPED") {
      throw new MonidServiceError("cancelled", "The Monid run was stopped before completing.");
    }
    if (status === "FAILED") {
      throw new MonidServiceError(
        "provider_error",
        cleanString(runPayload.reason ?? runPayload.message) ?? "Monid encountered an error running this search.",
      );
    }
    if (status && status !== "COMPLETED") {
      throw new MonidServiceError("provider_error", `Unexpected Monid run status "${status}".`);
    }

    const providerResponse = asRecord(runPayload.providerResponse);
    const providerHttp = typeof providerResponse.httpStatus === "number" ? providerResponse.httpStatus : null;
    if (providerHttp !== null && (providerHttp < 200 || providerHttp >= 300)) {
      const providerErr = cleanString(providerResponse.error ?? asRecord(providerResponse.error).message);
      if (providerHttp === 429) {
        throw new MonidServiceError(
          "quota_exceeded",
          providerErr ?? "Monid free TikTok rate limit reached. Try again later.",
          { httpStatus: 429 },
        );
      }
      if (providerHttp === 404) {
        throw new MonidServiceError(
          "not_found",
          providerErr ?? "Target was unavailable, private, or deleted.",
          { httpStatus: 404 },
        );
      }
      throw new MonidServiceError(
        "provider_error",
        providerErr ?? `TikTok data provider returned HTTP ${providerHttp}.`,
        { httpStatus: providerHttp },
      );
    }
    if (providerResponse.error) {
      const providerErr = cleanString(providerResponse.error ?? asRecord(providerResponse.error).message);
      throw new MonidServiceError(
        "provider_error",
        providerErr ?? "TikTok data provider returned an error.",
        { httpStatus: providerHttp },
      );
    }

    return runPayload.output !== undefined ? runPayload.output : runPayload;
  }

  private async fetchProfile(
    handle: string,
    signal?: AbortSignal,
  ): Promise<{ profile: ViralCreatorProfile | null; fromCache: boolean; status: "loaded" | "unavailable" | "quota_limited" }> {
    const key = handle.toLowerCase();
    const now = this.now();
    const cached = this.profileCache.get(key);
    if (cached && cached.expiresAt > now) {
      return {
        profile: cached.value,
        fromCache: true,
        status: cached.value ? "loaded" : "unavailable",
      };
    }

    try {
      const output = await this.runFreeEndpoint(MONID_TIKTOK_PROFILE_ENDPOINT, { handle }, signal);
      const profile = normalizeProfileOutput(output, handle);
      pruneCache(this.profileCache, MAX_PROFILE_CACHE, now);
      this.profileCache.set(key, { value: profile, expiresAt: now + PROFILE_CACHE_TTL_MS });
      return { profile, fromCache: false, status: "loaded" };
    } catch (error) {
      if (error instanceof MonidServiceError) {
        if (error.code === "cancelled" || error.code === "reconnect_required" || error.code === "not_connected" || error.code === "paid_endpoint_refused") {
          throw error;
        }
        if (error.code === "quota_exceeded") {
          return { profile: null, fromCache: false, status: "quota_limited" };
        }
        if (error.code === "not_found" || error.code === "provider_error" || error.code === "timeout") {
          pruneCache(this.profileCache, MAX_PROFILE_CACHE, now);
          this.profileCache.set(key, { value: null, expiresAt: now + PROFILE_UNAVAILABLE_TTL_MS });
          return { profile: null, fromCache: false, status: "unavailable" };
        }
      }
      debugLog(`monid: profile lookup failed for @${handle} (${error instanceof Error ? error.message : String(error)})`);
      return { profile: null, fromCache: false, status: "unavailable" };
    }
  }

  /**
   * Search TikTok videos through Monid's free sft endpoints with local view/follower filtering,
   * deduplication, bounded profile concurrency, and short TTL caching.
   */
  async searchTikTok(
    rawParams: unknown,
    options: { searchId?: string; signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<ViralSearchResult> {
    const parsed = viralSearchInput.parse(rawParams);
    const minViews = parsed.minViews ?? null;
    const maxFollowers = parsed.maxFollowers ?? null;

    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, Math.min(options.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS, DEFAULT_SEARCH_TIMEOUT_MS));
    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    if (options.searchId) {
      this.activeSearches.get(options.searchId)?.abort();
      this.activeSearches.set(options.searchId, controller);
    }

    try {
      const now = this.now();
      const cacheKey = JSON.stringify({
        q: parsed.query.toLowerCase(),
        sortBy: parsed.sortBy,
        postedWithin: parsed.postedWithin,
        limit: parsed.limit,
      });

      let candidates: RawSearchCandidate[];
      let cachedSearch = false;
      const cached = this.searchCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        candidates = cached.value;
        cachedSearch = true;
      } else {
        const body: Record<string, unknown> = {
          query: parsed.query,
          limit: parsed.limit,
          sortBy: parsed.sortBy,
        };
        if (parsed.postedWithin !== "any") {
          body.postedWithin = parsed.postedWithin;
        }
        const output = await this.runFreeEndpoint(MONID_TIKTOK_SEARCH_ENDPOINT, body, controller.signal);
        candidates = normalizeSearchOutput(output);
        pruneCache(this.searchCache, MAX_SEARCH_CACHE, now);
        this.searchCache.set(cacheKey, {
          value: candidates,
          expiresAt: now + SEARCH_CACHE_TTL_MS,
        });
      }

      // 1. Filter by minimum views FIRST so we never fetch profiles for filtered-out candidates.
      const viewPassed = minViews !== null
        ? candidates.filter((item) => item.views !== null && item.views >= minViews)
        : candidates;

      // 2. Collect distinct creator handles for profile enrichment (bounded concurrency).
      const uniqueHandles = [
        ...new Set(
          viewPassed
            .map((item) => item.authorHandle?.toLowerCase())
            .filter((h): h is string => Boolean(h)),
        ),
      ];

      const profiles = new Map<string, { profile: ViralCreatorProfile | null; status: "loaded" | "unavailable" | "quota_limited" }>();
      let profilesFetched = 0;
      let profilesUnavailable = 0;
      let hitProfileQuota = false;

      let cursor = 0;
      const workerCount = Math.min(PROFILE_CONCURRENCY, uniqueHandles.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < uniqueHandles.length) {
          if (controller.signal.aborted || hitProfileQuota) return;
          const handle = uniqueHandles[cursor];
          cursor += 1;
          const result = await this.fetchProfile(handle, controller.signal);
          if (result.status === "quota_limited") {
            hitProfileQuota = true;
            profiles.set(handle, { profile: null, status: "quota_limited" });
            return;
          }
          profiles.set(handle, { profile: result.profile, status: result.status });
          if (result.status === "loaded") profilesFetched += 1;
          else profilesUnavailable += 1;
        }
      });
      await Promise.all(workers);

      if (controller.signal.aborted) {
        throw new MonidServiceError("cancelled", "Search was cancelled locally.");
      }

      // 3. Attach creator profile metadata and apply maxFollowers filter honestly.
      const items: ViralVideoItem[] = [];
      let excludedUnknownFollowers = 0;

      for (const candidate of viewPassed) {
        const key = candidate.authorHandle?.toLowerCase() ?? null;
        const entry = key ? profiles.get(key) : undefined;
        const profile = entry?.profile ?? null;
        const profileStatus: ViralVideoItem["profileStatus"] = !key
          ? "unavailable"
          : entry
            ? entry.status
            : hitProfileQuota
              ? "quota_limited"
              : "skipped";
        const currentFollowers = profile?.followers ?? null;

        if (maxFollowers !== null) {
          if (currentFollowers === null) {
            excludedUnknownFollowers += 1;
            continue;
          }
          if (currentFollowers > maxFollowers) continue;
        }

        items.push({
          id: candidate.id,
          embedId: candidate.embedId,
          url: candidate.url,
          authorHandle: profile?.handle ?? candidate.authorHandle,
          authorDisplayName: profile?.displayName ?? candidate.authorDisplayName,
          authorAvatarUrl: profile?.avatarUrl ?? null,
          authorVerified: profile?.verified ?? null,
          currentFollowers,
          profileStatus,
          caption: candidate.caption,
          views: candidate.views,
          likes: candidate.likes,
          comments: candidate.comments,
          shares: candidate.shares,
          durationSeconds: candidate.durationSeconds,
          postedAt: candidate.postedAt,
          thumbnailUrl: candidate.thumbnailUrl,
        });
      }

      const warnings: string[] = [];
      if (hitProfileQuota) {
        warnings.push("Monid's free profile lookup limit was reached before all creator follower counts could load.");
      }
      if (excludedUnknownFollowers > 0) {
        warnings.push(
          `${excludedUnknownFollowers} candidate${excludedUnknownFollowers === 1 ? " was" : "s were"} excluded because current creator follower counts were unavailable.`,
        );
      } else if (profilesUnavailable > 0) {
        warnings.push(
          `Current follower counts were unavailable for ${profilesUnavailable} creator${profilesUnavailable === 1 ? "" : "s"}.`,
        );
      }

      return {
        query: parsed.query,
        filters: {
          sortBy: parsed.sortBy,
          postedWithin: parsed.postedWithin,
          minViews,
          maxFollowers,
          limit: parsed.limit,
        },
        fetchedCandidates: candidates.length,
        afterViewsFilter: viewPassed.length,
        matchedCount: items.length,
        profilesFetched,
        profilesUnavailable,
        excludedUnknownFollowers,
        partial: hitProfileQuota || profilesUnavailable > 0,
        warnings,
        cachedSearch,
        searchedAt: new Date(this.now()).toISOString(),
        items,
      };
    } catch (error) {
      if (timedOut) throw new MonidServiceError("timeout", "TikTok search took too long. Local requests stopped; try again.");
      throw error;
    } finally {
      clearTimeout(timeout);
      if (options.signal) options.signal.removeEventListener("abort", onExternalAbort);
      if (options.searchId && this.activeSearches.get(options.searchId) === controller) {
        this.activeSearches.delete(options.searchId);
      }
    }
  }
}
