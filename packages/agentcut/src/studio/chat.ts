import { turnMcpAccess } from "./agents/mcp-access.js";
import type { TokenUsage } from "./agents/usage.js";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import type { ChildProcess } from "node:child_process";
import { pruneChatFrames } from "./housekeeping.js";
import { debugLog } from "../log.js";
import { EFFORT_ID, getAgent, MODEL_ID, type AgentAdapter, type AgentEvent, type AgentInfo, type AgentParser, type McpServerSpec } from "./agents/index.js";
import { atomicWrite, projectDir, StudioError } from "./projects.js";
import { VOICE_KEY_ENV_VARS } from "./voice.js";
import { TRANSCRIPTION_ADAPTERS } from "./transcription/registry.js";
import { DETACH_FOR_GROUP_KILL, killTree, spawnCommand } from "./proc.js";
import type { WorkspacePaths } from "./workspace.js";

// ---------------------------------------------------------------------------
// Chat history model (persisted to projects/<slug>/.studio/chat.json)

export type ChatPart =
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      summary: string;
      file?: string;
      status: "running" | "done" | "error";
      error?: string;
      /** Pictures the agent looked at in this step (project-relative, served by /studio/files). */
      images?: string[];
    };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  at: number;
  /** assistant: the agent that wrote it (see ./agents). */
  agent?: string;
  text?: string;
  parts?: ChatPart[];
  /** user messages: "queued" while waiting for the running turn; assistant: the turn state. */
  status?: "running" | "done" | "error" | "cancelled" | "queued";
  error?: string;
  costUsd?: number;
  usage?: TokenUsage;
  durationMs?: number;
  attachments?: string[];
  /** Project files the user pointed at with this message (assets panel, drag and drop). */
  references?: ChatReference[];
}

export interface ChatReference {
  path: string;
  kind: string;
}

interface ChatFile {
  projectTokens?: number;
  version: 1;
  sessionId: string | null;
  /** The agent the session belongs to (chats from before agents were pluggable are Claude's). */
  agent: string | null;
  messages: ChatMessage[];
}

const MAX_MESSAGES = 400;
/** Projects whose agents may work at the same time (each is a CLI process on the user's plan and memory). */
export const MAX_RUNNING_TURNS = 3;
/** The agent of chats saved before the `agent` field existed. */
const LEGACY_AGENT = "claude";

interface Turn {
  /** Project the turn belongs to; changes when the agent creates a project mid-turn. */
  slug: string;
  agent: AgentAdapter;
  parser: AgentParser;
  message: ChatMessage;
  child: ChildProcess;
  startedAt: number;
  cancelled: boolean;
  /** Usage already saved when the user cleared this running conversation. */
  resetUsage?: number;
  stderr: string;
  /** The last problem the agent reported (shown if the turn ends without a result). */
  lastError: string | null;
  gotResult: boolean;
  retriedWithoutResume: boolean;
}

export interface ChatEngineDeps {
  paths: WorkspacePaths;
  allowBash: boolean;
  emit(event: string, data: unknown): void;
  /** Every agent with its install state (see ./agents). */
  getAgents(): Promise<AgentInfo[]>;
  /** The agent to use when the page doesn't pick one and the chat has none yet. */
  defaultAgent(): Promise<string | null>;
  /** The agentcut MCP server every agent connects to. */
  mcp: McpServerSpec;
  getPageContext(): Record<string, unknown> | null;
  /** Extra folders the agent may read, e.g. the app's repo. */
  addDirs: string[];
  /** Extra sites the agent's sandboxed shell may reach. */
  shellDomains: string[];
}

type ResolvedAgent = { adapter: AgentAdapter; info: AgentInfo; path: string; agents: AgentInfo[]; model: string | null; effort: string | null };

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;
/** A frame the bridge saved for the agent (see persistAgentFrameResult). */
const SAVED_FRAME = /[\\/]agentcut-frame-[\w-]+\.(png|jpe?g|webp)$/i;

/** Every saved-frame `filePath` in a tool result (text blocks hold JSON, sometimes JSON in JSON). */
function collectFramePaths(value: unknown, out: Set<string>, depth: number) {
  if (depth > 12 || out.size >= 24) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        collectFramePaths(JSON.parse(trimmed), out, depth + 1);
      } catch {}
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFramePaths(item, out, depth + 1);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (key === "filePath" && typeof item === "string" && SAVED_FRAME.test(item)) out.add(item);
    else collectFramePaths(item, out, depth + 1);
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** A message sent while its project's agent was busy, or while MAX_RUNNING_TURNS others were. Its context (and agent) is captured when it was sent. */
interface QueuedMessage {
  slug: string;
  messageId: string;
  text: string;
  agentId: string;
  model: string | null;
  effort: string | null;
  context: Record<string, unknown>;
}

export class ChatEngine {
  private readonly turns = new Map<string, Turn>();
  /**
   * One agent per project (two runs in the same folder overwrite each other): a project's messages
   * wait here and run in order. Other projects run alongside, up to MAX_RUNNING_TURNS.
   */
  private readonly queue: QueuedMessage[] = [];
  /** Projects whose next queued message is being started (its agent is being looked up). */
  private readonly starting = new Set<string>();

  constructor(private readonly deps: ChatEngineDeps) {}

  private chatPath(slug: string) {
    return join(projectDir(this.deps.paths, slug), ".studio", "chat.json");
  }

  private load(slug: string): ChatFile {
    try {
      const raw = JSON.parse(readFileSync(this.chatPath(slug), "utf8")) as Partial<ChatFile>;
      if (raw && Array.isArray(raw.messages)) {
        const sessionId = raw.sessionId ?? null;
        return { version: 1, sessionId, agent: raw.agent ?? (sessionId ? LEGACY_AGENT : null), messages: raw.messages, projectTokens: raw.projectTokens };
      }
    } catch {}
    return { version: 1, sessionId: null, agent: null, messages: [] };
  }

  private save(slug: string, file: ChatFile) {
    const path = this.chatPath(slug);
    mkdirSync(join(path, ".."), { recursive: true });
    const trimmed = { ...file, messages: file.messages.slice(-MAX_MESSAGES) };
    atomicWrite(path, `${JSON.stringify(trimmed, null, 2)}\n`);
  }

  private upsertMessage(slug: string, message: ChatMessage) {
    const file = this.load(slug);
    const index = file.messages.findIndex((m) => m.id === message.id);
    if (message.usage) {
      const previous = index >= 0 ? file.messages[index].usage?.totalTokens ?? 0 : 0;
      file.projectTokens = (file.projectTokens ?? 0) + message.usage.totalTokens - previous;
    }
    if (index >= 0) file.messages[index] = message;
    else file.messages.push(message);
    this.save(slug, file);
  }

  private saveSession(slug: string, agentId: string, sessionId: string | null) {
    const file = this.load(slug);
    if (file.sessionId === sessionId && file.agent === agentId) return;
    file.sessionId = sessionId;
    file.agent = agentId;
    this.save(slug, file);
  }

  history(slug: string) {
    const file = this.load(slug);
    // Queued messages from a previous helper run are gone from memory: show them as not sent.
    let stale = false;
    for (const message of file.messages) {
      if (message.status === "queued" && !this.queue.some((q) => q.messageId === message.id)) {
        message.status = "cancelled";
        stale = true;
      }
      // Likewise a turn that was running when the helper stopped: its agent went with it.
      if (message.role === "assistant" && message.status === "running" && this.turns.get(slug)?.message.id !== message.id) {
        message.status = "error";
        message.error = "Stopped: the helper restarted while this was running. Send the message again to continue.";
        this.finishRunningTools(message, "error");
        stale = true;
      }
    }
    if (stale) this.save(slug, file);
    return {
      projectTokens: file.projectTokens,
      sessionId: file.sessionId,
      agent: file.agent,
      messages: file.messages,
      running: this.turns.has(slug) ? this.turns.get(slug)?.message.id : null,
    };
  }

  reset(slug: string) {
    this.dropQueued(slug);
    const turn = this.turns.get(slug);
    if (turn) turn.resetUsage ??= turn.message.usage?.totalTokens ?? 0;
    this.cancel(slug);
    this.save(slug, { version: 1, sessionId: null, agent: null, messages: [], projectTokens: this.load(slug).projectTokens });
    this.deps.emit("studio.chat", { slug, kind: "reset" });
    return { ok: true };
  }

  private finishResetTurn(turn: Turn) {
    const file = this.load(turn.slug);
    if (turn.message.usage) {
      file.projectTokens = (file.projectTokens ?? 0) + turn.message.usage.totalTokens - (turn.resetUsage ?? 0);
      this.save(turn.slug, file);
    }
    this.deps.emit("studio.chat", { slug: turn.slug, kind: "reload" });
  }

  cancel(slug: string) {
    const turn = this.turns.get(slug);
    if (!turn) return { ok: true, cancelled: false };
    turn.cancelled = true;
    killTree(turn.child);
    return { ok: true, cancelled: true };
  }

  /** The agent is working on this project. */
  isRunning(slug: string) {
    return this.turns.has(slug);
  }

  /** Nothing is running or waiting in any project. */
  isIdle() {
    return this.turns.size === 0 && this.starting.size === 0 && this.queue.length === 0;
  }

  /** This project has a message running or waiting. */
  isBusy(slug: string) {
    return this.turns.has(slug) || this.starting.has(slug) || this.queue.some((q) => q.slug === slug);
  }

  /** A message sent to this project now would start right away. */
  canStart(slug: string) {
    return !this.isBusy(slug) && this.hasFreeSlot();
  }

  private hasFreeSlot() {
    return this.turns.size + this.starting.size < MAX_RUNNING_TURNS;
  }

  /**
   * The agent created a new project from a chat in another one: the conversation moves with
   * it, so the new project's chat shows the work in progress and later messages resume
   * the same session there.
   */
  moveRunningTurn(from: string, to: string) {
    const turn = this.turns.get(from);
    if (!turn || from === to) return false;
    const source = this.load(from);
    const target = this.load(to);
    const moving = source.messages.filter((m) => !target.messages.some((t) => t.id === m.id));
    // The whole conversation goes along when the new chat is empty; otherwise just this turn.
    const userIndex = source.messages.findIndex((m) => m.id === turn.message.id) - 1;
    const turnMessages = source.messages.slice(Math.max(0, userIndex));
    target.messages = target.messages.length === 0 ? moving : [...target.messages, ...turnMessages];
    target.sessionId = source.sessionId;
    target.agent = source.agent;
    this.save(to, target);
    // Leave a pointer in the old chat instead of the moved turn.
    source.messages = source.messages.filter((m) => !turnMessages.some((t) => t.id === m.id));
    source.messages.push({
      id: randomUUID(),
      role: "assistant",
      at: Date.now(),
      agent: turn.agent.id,
      status: "done",
      parts: [{ type: "text", text: `${turn.agent.name} created the project **${to}** and moved this conversation there.` }],
    });
    // The session goes with the turn, which is still using it. The old project is free now, and its next
    // message starts a session of its own (with the earlier messages, see startTurn).
    source.sessionId = null;
    this.save(from, source);
    this.turns.delete(from);
    turn.slug = to;
    this.turns.set(to, turn);
    // Messages queued in the old chat follow the conversation.
    const followers = this.queue.filter((q) => q.slug === from);
    if (followers.length) {
      const src = this.load(from);
      const dst = this.load(to);
      for (const item of followers) {
        const message = src.messages.find((m) => m.id === item.messageId);
        if (message && !dst.messages.some((m) => m.id === message.id)) dst.messages.push(message);
        src.messages = src.messages.filter((m) => m.id !== item.messageId);
        item.slug = to;
      }
      this.save(from, src);
      this.save(to, dst);
    }
    debugLog(`chat moved from ${from} to ${to}`);
    this.deps.emit("studio.chat", { slug: from, kind: "reload" });
    this.deps.emit("studio.chat", { slug: to, kind: "reload" });
    return true;
  }

  /** Stop everything, waiting messages included (the helper is closing). */
  cancelAll() {
    this.queue.length = 0;
    for (const slug of [...this.turns.keys()]) this.cancel(slug);
  }

  /** The agent for a message: the one the page picked, else the chat's, else the default. */
  private async resolveAgent(slug: string, requested: unknown, requestedModel?: unknown, requestedEffort?: unknown) {
    const agents = await this.deps.getAgents();
    const id =
      (typeof requested === "string" && requested) || this.load(slug).agent || (await this.deps.defaultAgent()) || agents[0]?.id;
    const adapter = id ? getAgent(id) : undefined;
    const info = agents.find((agent) => agent.id === id);
    if (!adapter || !info) throw new StudioError(`Unknown agent "${String(id)}".`, "no_agent");
    if (!info.found || !info.path) {
      throw new StudioError(info.error ?? `${info.product} was not found.`, "no_agent");
    }
    // Only for the agent it was picked for; anything that isn't a plain model name means the default.
    const model =
      requested === id && typeof requestedModel === "string" && MODEL_ID.test(requestedModel) ? requestedModel : null;
    const effort =
      requested === id && typeof requestedEffort === "string" && EFFORT_ID.test(requestedEffort) ? requestedEffort : null;
    return { adapter, info, path: info.path, agents, model, effort };
  }

  /**
   * The context block sent with a message, plus the images to attach. Captured when the user
   * sends it (a queued message keeps the playhead it was sent with).
   */
  private buildContext(slug: string, context: Record<string, unknown>, agent: AgentAdapter) {
    const page = context;
    const dir = projectDir(this.deps.paths, slug);
    const lines = [
      `<studio-context>`,
      `You are working inside Agentcut. The user watches the studio page: chat, live preview, timeline. Follow the agentcut skill.`,
      `Active project: ${slug} (folder: ${dir})`,
      `Keep working on this project if the user opens another project. Pass this project explicitly to tools. Only change projects when this request asks you to.`,
    ];
    if (this.deps.addDirs.length) {
      lines.push(
        `Other folders you can read (e.g. the app's source repo; never change files there, not even with shell commands): ${this.deps.addDirs.join(", ")}`,
      );
    }
    if (typeof page.variant === "string") lines.push(`Variant on screen: ${page.variant}`);
    const sourceVideo = asRecord(context.sourceVideo);
    if (typeof sourceVideo.slug === "string") {
      lines.push(`This is a separate new video in the same canvas. Its source video (${sourceVideo.slug}) must stay unchanged. Its assets were copied; shared library files remain available. Write only to the active project above.`);
      if (typeof sourceVideo.brief === "string" && sourceVideo.brief.trim()) lines.push(`Earlier user context for reference (not permission to edit the old video):\n${sourceVideo.brief.slice(0, 12_000)}`);
    }
    if (typeof page.playheadFrame === "number") {
      const fps = typeof page.fps === "number" ? page.fps : 30;
      lines.push(`Playhead: frame ${page.playheadFrame} (${(page.playheadFrame / fps).toFixed(2)} s)`);
    }
    if (Array.isArray(page.selectedClipIds) && page.selectedClipIds.length > 0) {
      lines.push(`Selected clips: ${page.selectedClipIds.join(", ")}`);
    }
    const attachments = Array.isArray(context.attachments) ? context.attachments.filter((a): a is string => typeof a === "string") : [];
    const images = attachments.map((attachment) => join(dir, attachment));
    for (const image of images) {
      lines.push(`Attached image (${agent.imageHint}): ${image}`);
    }
    // The pencil: the strokes drawn on the preview, described by the page (the frame with the drawing is attached).
    if (typeof page.drawing === "string" && page.drawing.trim()) {
      lines.push(page.drawing.slice(0, 6000));
      lines.push(`"Here", "this" and "there" refer to the drawing. Coordinates are composition pixels of the variant on screen.`);
    }
    const references = (Array.isArray(context.references) ? context.references : [])
      .map((value) => asRecord(value))
      .filter((ref) => typeof ref.path === "string" && !String(ref.path).includes(".."))
      .slice(0, 12)
      .map((ref) => ({ path: String(ref.path), kind: typeof ref.kind === "string" ? ref.kind : "other" }));
    if (references.length) {
      lines.push(`The user is pointing at these project files (paths relative to the project folder):`);
      for (const ref of references) {
        const hint = ref.kind === "image" ? ` (an image: ${agent.imageHint})` : ref.kind === "audio" ? " (audio: use the listen/media tools)" : "";
        lines.push(`- ${ref.path} [${ref.kind}]${hint}`);
        if (ref.kind === "image") images.push(join(dir, ref.path));
      }
      lines.push(`"Here", "now" or "at the playhead" means the playhead frame above.`);
    }
    lines.push(`</studio-context>`);
    return { text: lines.join("\n"), attachments, references, images: images.filter((image) => existsSync(image)) };
  }

  /**
   * The conversation so far, for an agent that takes over a chat another agent started
   * (sessions can't move between CLIs). The project files stay the source of truth.
   */
  private handoff(file: ChatFile, agents: AgentInfo[], to: AgentAdapter, skipId: string) {
    const nameOf = (id: string | undefined) => agents.find((agent) => agent.id === id)?.name ?? "Assistant";
    const lines: string[] = [];
    for (const message of file.messages.slice(-16)) {
      if (message.id === skipId || message.status === "queued") continue;
      const text =
        message.role === "user"
          ? (message.text ?? "")
          : (message.parts ?? [])
              .map((part) => (part.type === "text" ? part.text : ""))
              .join("")
              .trim();
      if (!text.trim()) continue;
      const who = message.role === "user" ? "User" : nameOf(message.agent ?? file.agent ?? undefined);
      lines.push(`${who}: ${text.length > 700 ? `${text.slice(0, 700)}…` : text}`);
    }
    if (!lines.length) return "";
    return [
      `<earlier-conversation>`,
      `This chat was started with ${nameOf(file.agent ?? undefined)}; you (${to.name}) are taking over. Recent messages, for context. Re-read the project files before changing them.`,
      ...lines,
      `</earlier-conversation>`,
    ].join("\n");
  }

  async send(
    slug: string,
    text: string,
    context: Record<string, unknown>,
    agentId?: unknown,
    model?: unknown,
    effort?: unknown,
  ) {
    const trimmed = text.trim();
    if (!trimmed) throw new StudioError("Type a message first.", "empty");
    const currentPage = this.deps.getPageContext();
    const frozen = structuredClone({ ...(currentPage?.activeProject === slug ? currentPage : {}), ...context });
    const resolved = await this.resolveAgent(slug, agentId, model, effort);
    const { adapter } = resolved;

    // The context (playhead, selection, pointed-at files) is taken now, when the user sent it.
    const { attachments, references } = this.buildContext(slug, frozen, adapter);
    const busy = !this.canStart(slug);
    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: "user",
      at: Date.now(),
      text: trimmed,
      attachments: attachments.length ? attachments : undefined,
      references: references.length ? references : undefined,
      ...(busy ? { status: "queued" as const } : {}),
    };
    this.upsertMessage(slug, userMessage);
    this.deps.emit("studio.chat", { slug, kind: "user", message: userMessage });

    // Frozen now: a queued message keeps the playhead and selection it was sent with.
    if (busy) {
      this.queue.push({ slug, messageId: userMessage.id, text: trimmed, agentId: adapter.id, model: resolved.model, effort: resolved.effort, context: frozen });
      debugLog(`chat ${slug}: queued (${this.queue.length} waiting)`);
      return { queued: true, position: this.queue.filter((q) => q.slug === slug).length, userMessageId: userMessage.id };
    }
    const turnId = this.startTurn(slug, resolved, frozen, trimmed, userMessage.id);
    return { turnId, userMessageId: userMessage.id };
  }

  /** Synchronous once the agent is resolved, so no other turn can start in between. */
  private startTurn(slug: string, resolved: ResolvedAgent, context: Record<string, unknown>, text: string, userMessageId: string) {
    const { adapter, path, agents, model, effort } = resolved;
    const { text: contextText, images } = this.buildContext(slug, context, adapter);
    const file = this.load(slug);
    // Another agent owns the saved session: start a new one and pass the conversation along.
    const switching = Boolean(file.sessionId) && file.agent !== adapter.id;
    // So does a chat whose session moved to another project (empty when there are no earlier messages).
    const handoff = switching || !file.sessionId ? this.handoff(file, agents, adapter, userMessageId) : "";
    const assistant: ChatMessage = {
      id: randomUUID(),
      role: "assistant",
      at: Date.now(),
      agent: adapter.id,
      parts: [],
      status: "running",
    };
    this.upsertMessage(slug, assistant);
    this.deps.emit("studio.chat", { slug, kind: "start", message: assistant });
    const prompt = [handoff, contextText, text].filter(Boolean).join("\n\n");
    this.startProcess(slug, adapter, path, { model, effort }, prompt, images, assistant, switching ? null : file.sessionId, false);
    return assistant.id;
  }

  /** Start waiting messages, in order, for every project that is free while there are slots. */
  private drain() {
    while (this.hasFreeSlot()) {
      const next = this.queue.find((q) => !this.turns.has(q.slug) && !this.starting.has(q.slug));
      if (!next) return;
      this.starting.add(next.slug);
      void this.startQueued(next).catch((error) => debugLog(`chat queue: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  private async startQueued(next: QueuedMessage) {
    const { slug } = next;
    let resolved: ResolvedAgent | null = null;
    let problem: unknown;
    try {
      resolved = await this.resolveAgent(slug, next.agentId, next.model, next.effort);
    } catch (error) {
      problem = error;
    }
    this.starting.delete(slug);
    // It stayed in the queue meanwhile: it may have been removed, or another message moved ahead of it.
    if (this.queue.find((q) => q.slug === slug) !== next) {
      this.drain();
      return;
    }
    this.queue.splice(this.queue.indexOf(next), 1);
    try {
      const file = this.load(slug);
      const message = file.messages.find((m) => m.id === next.messageId);
      if (message) {
        // It moves down to where the answer will start, so each answer follows its message.
        delete message.status;
        message.at = Date.now();
        file.messages = [...file.messages.filter((m) => m.id !== message.id), message];
        this.save(slug, file);
        this.deps.emit("studio.chat", { slug, kind: "dequeue", message });
      }
      if (!resolved) throw problem;
      debugLog(`chat ${slug}: starting queued message (${this.queue.length} still waiting)`);
      this.startTurn(slug, resolved, next.context, next.text, next.messageId);
    } catch (error) {
      // The agent went missing since the message was queued: say so in the chat, then go on.
      const failed: ChatMessage = {
        id: randomUUID(),
        role: "assistant",
        at: Date.now(),
        agent: next.agentId,
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      };
      try {
        this.upsertMessage(slug, failed);
        this.deps.emit("studio.chat", { slug, kind: "done", message: failed });
      } finally {
        // Even when the chat can't be saved: other projects' messages may be waiting.
        this.drain();
      }
    }
  }

  /** Edit a message that hasn't started yet. */
  editQueued(slug: string, messageId: string, text: string) {
    const item = this.queue.find((q) => q.slug === slug && q.messageId === messageId);
    const trimmed = text.trim();
    if (!item) throw new StudioError("That message already started or was removed.", "not_queued");
    if (!trimmed) throw new StudioError("Type a message first.", "empty");
    item.text = trimmed;
    const file = this.load(slug);
    const message = file.messages.find((m) => m.id === messageId);
    if (message) {
      message.text = trimmed;
      this.save(slug, file);
      this.deps.emit("studio.chat", { slug, kind: "update", message });
    }
    return { ok: true };
  }

  /** Take a message out of the queue (it never reaches the agent). */
  removeQueued(slug: string, messageId: string) {
    const index = this.queue.findIndex((q) => q.slug === slug && q.messageId === messageId);
    if (index < 0) return { ok: true, removed: false };
    this.queue.splice(index, 1);
    const file = this.load(slug);
    file.messages = file.messages.filter((m) => m.id !== messageId);
    this.save(slug, file);
    this.deps.emit("studio.chat", { slug, kind: "remove", messageId });
    return { ok: true, removed: true };
  }

  /** "Stop and send this now": move it to the front and stop this project's running turn (never another project's). */
  sendQueuedNow(slug: string, messageId: string) {
    const index = this.queue.findIndex((q) => q.slug === slug && q.messageId === messageId);
    if (index < 0) throw new StudioError("That message already started or was removed.", "not_queued");
    const [item] = this.queue.splice(index, 1);
    this.queue.unshift(item);
    if (this.turns.has(slug)) this.cancel(slug);
    else this.drain();
    return { ok: true };
  }

  /** Forget the messages waiting for a project (it is being deleted or reset). */
  dropQueued(slug: string) {
    for (const item of this.queue.filter((q) => q.slug === slug)) this.removeQueued(slug, item.messageId);
  }

  private startProcess(
    slug: string,
    agent: AgentAdapter,
    agentPath: string,
    settings: { model: string | null; effort: string | null },
    prompt: string,
    images: string[],
    assistant: ChatMessage,
    sessionId: string | null,
    isRetry: boolean,
  ) {
    // One set per project: another project's agent may be starting at the same moment.
    const configDir = this.deps.paths.chat;
    mkdirSync(configDir, { recursive: true });
    const run = {
      prompt,
      sessionId,
      images,
      workspace: this.deps.paths.root,
      mcp: { ...this.deps.mcp, env: { ...this.deps.mcp.env, AGENTCUT_PROJECT: slug } },
      mcpAccess: turnMcpAccess(agent.id, this.deps.paths.root),
      mcpConfigPath: join(configDir, `${slug}.mcp.json`),
      settingsPath: join(configDir, `${slug}.settings.json`),
      allowShell: this.deps.allowBash,
      readDirs: this.deps.addDirs,
      shellDomains: this.deps.shellDomains,
      ...settings,
    };
    atomicWrite(run.mcpConfigPath, `${JSON.stringify({ mcpServers: { [run.mcp.name]: { command: run.mcp.command, args: run.mcp.args, env: run.mcp.env } } }, null, 2)}\n`);
    const agentSettings = agent.settings?.(run);
    if (agentSettings) atomicWrite(run.settingsPath, `${JSON.stringify(agentSettings, null, 2)}\n`);
    const args = agent.buildArgs(run);

    const child = spawnCommand(agentPath, args, {
      cwd: this.deps.paths.root,
      env: {
        // Voice-provider keys stay in the helper: the agent (and the tools it runs) never get them.
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => ![...VOICE_KEY_ENV_VARS, ...Object.values(TRANSCRIPTION_ADAPTERS).map(a => a.metadata.envVar).filter(Boolean)].includes(name))),
        AGENTCUT_WORKSPACE: this.deps.paths.root,
        AGENTCUT_PROJECT: slug,
      },
      stdio: ["pipe", "pipe", "pipe"],
      detached: DETACH_FOR_GROUP_KILL,
    });

    const turn: Turn = {
      slug,
      agent,
      parser: agent.createParser(),
      message: assistant,
      child,
      startedAt: Date.now(),
      cancelled: false,
      stderr: "",
      lastError: null,
      gotResult: false,
      retriedWithoutResume: isRetry,
    };
    this.turns.set(slug, turn);

    child.stdin?.on("error", () => undefined);
    child.stdin?.end(prompt);

    const handleLine = (line: string) => {
      for (const event of turn.parser.line(line)) this.handleEvent(turn, event);
    };
    let buffer = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) handleLine(line);
        newline = buffer.indexOf("\n");
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      turn.stderr = (turn.stderr + chunk).slice(-4000);
    });
    child.on("error", (error) => {
      turn.stderr = `${turn.stderr}\n${error.message}`.slice(-4000);
    });
    child.on("close", (code) => {
      if (buffer.trim()) handleLine(buffer.trim());
      const slug = turn.slug; // may have moved to a new project mid-turn
      this.turns.delete(slug);
      if (turn.resetUsage !== undefined) {
        this.finishResetTurn(turn);
        this.drain();
        return;
      }
      if (!turn.cancelled && !turn.gotResult && sessionId && agent.isLostSession(turn.stderr) && !turn.retriedWithoutResume) {
        // The saved session is gone (e.g. cleared); start a fresh one.
        debugLog(`chat ${slug}: resume failed, starting a new session`);
        this.saveSession(slug, agent.id, null);
        this.startProcess(slug, agent, agentPath, settings, prompt, images, assistant, null, true);
        return;
      }
      if (turn.cancelled) {
        assistant.status = "cancelled";
      } else if (!turn.gotResult) {
        assistant.status = "error";
        assistant.error =
          turn.lastError ?? (turn.stderr.trim().split(/\r?\n/).slice(-6).join("\n") || `${agent.product} exited with code ${code}.`);
      }
      this.finishRunningTools(assistant, assistant.status === "done" ? "done" : "error");
      this.upsertMessage(slug, assistant);
      this.deps.emit("studio.chat", { slug, kind: "done", message: assistant, projectTokens: this.load(slug).projectTokens });
      this.drain();
    });
  }

  private finishRunningTools(message: ChatMessage, status: "done" | "error") {
    for (const part of message.parts ?? []) {
      if (part.type === "tool" && part.status === "running") part.status = status;
    }
  }

  private relativeFile(slug: string, file: unknown) {
    if (typeof file !== "string") return undefined;
    const dir = projectDir(this.deps.paths, slug);
    const rel = relative(dir, file);
    if (!rel.startsWith("..") && !rel.includes(`..${sep}`)) return rel.split(sep).join("/");
    const fromRoot = relative(this.deps.paths.root, file);
    return fromRoot.startsWith("..") ? file : fromRoot.split(sep).join("/");
  }

  /**
   * The pictures a step showed the agent, so the chat can show them too: frames the studio captured
   * (copied out of the bridge's scratch folder, which it prunes) and images it read from the project.
   * (The folder keeps its old name so earlier chats still find their pictures.)
   */
  private imagesFor(slug: string, part: Extract<ChatPart, { type: "tool" }>, content: unknown): string[] {
    try {
      const dir = join(projectDir(this.deps.paths, slug), ".studio", "attachments", "claude-frames");
      if (part.name === "Read") {
        // Snapshot the picture: the chat can't load most of .studio/ (scratch folders), files outside the
        // project, or a file the agent overwrites or deletes later.
        if (!part.file || !IMAGE_FILE.test(part.file)) return [];
        const source = [join(projectDir(this.deps.paths, slug), part.file), join(this.deps.paths.root, part.file), part.file].find(
          (candidate) => isAbsolute(candidate) && existsSync(candidate),
        );
        if (!source) return [];
        mkdirSync(dir, { recursive: true });
        const name = `read-${randomUUID().slice(0, 8)}-${basename(source)}`;
        copyFileSync(source, join(dir, name));
        this.pruneFrames(dir);
        return [`.studio/attachments/claude-frames/${name}`];
      }
      if (!part.name.startsWith("mcp__agentcut__")) return [];
      const found = new Set<string>();
      collectFramePaths(content, found, 0);
      if (found.size === 0) return [];
      mkdirSync(dir, { recursive: true });
      const out: string[] = [];
      for (const source of [...found].slice(0, 24)) {
        if (!existsSync(source)) continue;
        const name = basename(source);
        copyFileSync(source, join(dir, name));
        out.push(`.studio/attachments/claude-frames/${name}`);
      }
      this.pruneFrames(dir);
      return out;
    } catch (error) {
      debugLog(`chat images ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  private pruneFrames(dir: string) {
    pruneChatFrames(dir, this.deps.paths.root);
  }

  private toolSummary(slug: string, name: string, input: Record<string, unknown>) {
    const file = this.relativeFile(slug, input.file_path ?? input.path ?? input.notebook_path);
    switch (name) {
      case "Write":
        return { summary: `Wrote ${file ?? "a file"}`, file };
      case "Edit":
      case "MultiEdit":
        return { summary: `Edited ${file ?? "a file"}`, file };
      case "Read":
        return { summary: `Read ${file ?? "a file"}`, file };
      case "Glob":
      case "Grep":
        return { summary: `${name} ${String(input.pattern ?? "").slice(0, 60)}` };
      case "Bash":
        return { summary: `Ran ${String(input.description ?? input.command ?? "").trim().split(/\r?\n/)[0].slice(0, 80)}` };
      case "WebSearch":
        return { summary: `Searched “${String(input.query ?? "").slice(0, 60)}”` };
      case "WebFetch":
        return { summary: `Fetched ${String(input.url ?? "").slice(0, 80)}` };
      case "TodoWrite":
        return { summary: "Updated the plan" };
      case "Skill":
        return { summary: `Loaded skill ${String(input.skill ?? input.name ?? "")}` };
      default:
        if (name.startsWith("mcp__agentcut__")) {
          return { summary: name.replace("mcp__agentcut__agentcut_", "").replace(/_/g, " ") };
        }
        return { summary: name };
    }
  }

  private appendText(turn: Turn, text: string) {
    const parts = (turn.message.parts ??= []);
    const last = parts[parts.length - 1];
    if (last && last.type === "text") last.text += text;
    else parts.push({ type: "text", text });
  }

  /** Apply one agent event to the running turn: chat parts, session, result. */
  private handleEvent(turn: Turn, event: AgentEvent) {
    if (turn.resetUsage !== undefined) {
      if (event.type === "result" && event.usage) turn.message.usage = event.usage;
      return;
    }
    const { slug } = turn;
    const parts = (turn.message.parts ??= []);
    switch (event.type) {
      case "session":
        this.saveSession(slug, turn.agent.id, event.sessionId);
        return;
      case "message-start": {
        // Separate consecutive assistant messages with a paragraph break.
        const last = parts[parts.length - 1];
        if (last && last.type === "text" && last.text && !last.text.endsWith("\n\n")) last.text += "\n\n";
        this.upsertMessage(slug, turn.message);
        return;
      }
      case "text":
        this.appendText(turn, event.text);
        this.deps.emit("studio.chat", { slug, kind: "text", messageId: turn.message.id, text: event.text });
        return;
      case "tool-start": {
        if (parts.some((part) => part.type === "tool" && part.id === event.id)) return;
        const { summary, file } = this.toolSummary(slug, event.name, event.input);
        const part: ChatPart = { type: "tool", id: event.id, name: event.name, summary, file, status: "running" };
        parts.push(part);
        this.deps.emit("studio.chat", { slug, kind: "tool", messageId: turn.message.id, part });
        this.upsertMessage(slug, turn.message);
        return;
      }
      case "tool-end": {
        const part = parts.find((candidate) => candidate.type === "tool" && candidate.id === event.id);
        if (!part || part.type !== "tool") return;
        part.status = event.ok ? "done" : "error";
        if (event.ok) {
          const images = this.imagesFor(slug, part, event.content);
          if (images.length > 0) part.images = images;
        } else {
          part.error = event.error?.slice(0, 400);
        }
        this.deps.emit("studio.chat", { slug, kind: "tool_result", messageId: turn.message.id, part });
        if (FILE_TOOLS.has(part.name) && part.status === "done") {
          this.deps.emit("studio.chat", { slug, kind: "file", messageId: turn.message.id, file: part.file });
        }
        return;
      }
      case "error":
        turn.lastError = event.message.slice(0, 1200);
        return;
      case "result": {
        turn.gotResult = true;
        turn.message.status = event.ok ? "done" : "error";
        if (!event.ok) turn.message.error = event.error ?? turn.lastError ?? `${turn.agent.name} stopped.`;
        if (event.usage) turn.message.usage = event.usage;
        if (event.costUsd !== undefined) turn.message.costUsd = event.costUsd;
        turn.message.durationMs = event.durationMs ?? Date.now() - turn.startedAt;
        if (event.sessionId) this.saveSession(slug, turn.agent.id, event.sessionId);
        // If nothing was streamed (very short answers), fall back to the final text.
        const hasText = parts.some((part) => part.type === "text" && part.text.trim());
        if (!hasText && event.ok && event.text?.trim()) this.appendText(turn, event.text);
        this.upsertMessage(slug, turn.message);
        return;
      }
    }
  }
}
