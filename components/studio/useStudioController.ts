"use client";

import type { NewVideoRequest } from "@/lib/studio/video-requests";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { PlayerRef } from "@remotion/player";
import { toast } from "sonner";
import { APP_VERSION } from "@/lib/version";
import {
  StudioBridge,
  StudioRequestError,
  type StudioBridgeStatus,
} from "@/lib/studio/bridge";
import { forgetDecodedAudio } from "@/lib/studio/audio/decode";
import { evaluateStudioBundle, fetchStudioBundle } from "@/lib/studio/bundle";
import { usePlayheadReset } from "@/components/studio/usePlaying";
import { rebaseEdit, sameData } from "@/lib/studio/edit";
import { createFrameStore } from "@/lib/studio/frame-store";
import { createPreviewPerfStore } from "@/lib/studio/preview-perf";
import { formatBytes } from "@/lib/studio/format";
import {
  runStudioTool,
  type StudioExportJobUpdate,
  type StudioToolContext,
} from "@/lib/studio/agent-tools";
import type {
  AssetEntry,
  BundleSummary,
  ChatHistory,
  ChatReference,
  ChatMessage,
  ChatPart,
  OpenProjectResult,
  ProjectPayload,
  ProjectSummary,
  StudioInfo,
  LoadedModule,
  StudioDoc,
  StudioLayers,
  StudioProject,
  ValidationIssue,
} from "@/lib/studio/types";

const LAST_PROJECT_KEY = "agentcut.lastProject";
const WRITE_DEBOUNCE_MS = 300;
const UNDO_LIMIT = 100;

export type { LoadedModule, StudioDoc } from "@/lib/studio/types";

export type ExportJob = StudioExportJobUpdate;

// How long an agent tool waits for the user to open its project. Under the helper's shortest
// timeout for page tools (1 minute), so the agent gets this explanation rather than a timeout.
const PREVIEW_WAIT_MS = 50_000;

interface PreviewWait {
  slug: string;
  resolve(): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

function readLastProject() {
  try {
    return window.localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

function writeLastProject(slug: string) {
  try {
    window.localStorage.setItem(LAST_PROJECT_KEY, slug);
  } catch {}
}

function normalizeLayers(raw: unknown): StudioLayers {
  const value = raw as StudioLayers;
  return {
    ...value,
    markers: Array.isArray(value.markers) ? value.markers : [],
  };
}

/**
 * The document after the helper sent `payload`. When layers.json itself didn't change, the layers on
 * screen stay: they can hold an edit that is still on its way to disk (a ripple trim saves the
 * video's length first). `reload` drops them, for an edit that couldn't be saved.
 */
function mergePayload(
  previous: StudioDoc | null,
  payload: ProjectPayload & { dir?: string },
  reload = false,
): StudioDoc {
  const sameProject = previous?.slug === payload.slug;
  const keepLayers =
    !reload && sameProject && previous.layers && previous.layersHash === payload.layersHash;
  return {
    slug: payload.slug,
    project: payload.projectValid
      ? (payload.project as StudioProject)
      : sameProject
        ? previous.project
        : null,
    layers: keepLayers
      ? previous.layers
      : payload.layersValid
        ? normalizeLayers(payload.layers)
        : sameProject
          ? previous.layers
          : null,
    layersHash: payload.layersHash,
    projectHash: payload.projectHash,
    issues: payload.issues,
    scenes: payload.scenes,
    dir: payload.dir ?? (sameProject ? previous.dir : null),
  };
}

function applyChatEvent(
  chat: ChatHistory,
  data: Record<string, unknown>,
): ChatHistory {
  const kind = data.kind;
  const messages = chat.messages;
  const replace = (id: unknown, fn: (message: ChatMessage) => ChatMessage) =>
    messages.map((message) => (message.id === id ? fn(message) : message));
  switch (kind) {
    case "reset":
      return { sessionId: null, messages: [], running: null, projectTokens: chat.projectTokens };
    case "user":
    case "start": {
      const message = data.message as ChatMessage;
      if (messages.some((m) => m.id === message.id)) return chat;
      return {
        ...chat,
        messages: [...messages, message],
        running: kind === "start" ? message.id : chat.running,
      };
    }
    case "update": {
      const message = data.message as ChatMessage;
      return { ...chat, messages: replace(message.id, () => message) };
    }
    case "dequeue": {
      // A queued message starts: it moves down to where the answer begins.
      const message = data.message as ChatMessage;
      return {
        ...chat,
        messages: [...messages.filter((m) => m.id !== message.id), message],
      };
    }
    case "remove":
      return {
        ...chat,
        messages: messages.filter((m) => m.id !== data.messageId),
      };
    case "text":
      return {
        ...chat,
        messages: replace(data.messageId, (message) => {
          const parts = [...(message.parts ?? [])];
          const last = parts[parts.length - 1];
          if (last && last.type === "text")
            parts[parts.length - 1] = {
              ...last,
              text: last.text + String(data.text ?? ""),
            };
          else parts.push({ type: "text", text: String(data.text ?? "") });
          return { ...message, parts };
        }),
      };
    case "tool":
    case "tool_result": {
      const part = data.part as ChatPart;
      return {
        ...chat,
        messages: replace(data.messageId, (message) => {
          const parts = [...(message.parts ?? [])];
          const index = parts.findIndex(
            (p) =>
              p.type === "tool" && part.type === "tool" && p.id === part.id,
          );
          if (index >= 0) parts[index] = part;
          else parts.push(part);
          return { ...message, parts };
        }),
      };
    }
    case "done": {
      const message = data.message as ChatMessage;
      const exists = messages.some((m) => m.id === message.id);
      return {
        ...chat,
        projectTokens: typeof data.projectTokens === "number" ? data.projectTokens : chat.projectTokens,
        messages: exists
          ? replace(message.id, () => message)
          : [...messages, message],
        running: chat.running === message.id ? null : chat.running,
      };
    }
    default:
      return chat;
  }
}

export function useStudioController() {
  const [frameStore] = useState(() => createFrameStore());
  const [previewPerf] = useState(() => createPreviewPerfStore());
  const playerRef = useRef<PlayerRef | null>(null);
  const bridgeRef = useRef<StudioBridge | null>(null);

  const [status, setStatus] = useState<StudioBridgeStatus>("connecting");
  const [info, setInfo] = useState<StudioInfo | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [doc, setDoc] = useState<StudioDoc | null>(null);
  const [opening, setOpening] = useState(false);
  const [bundle, setBundle] = useState<BundleSummary | null>(null);
  const [loaded, setLoaded] = useState<LoadedModule | null>(null);
  const [moduleError, setModuleError] = useState<string | null>(null);
  const [assets, setAssets] = useState<AssetEntry[]>([]);
  const [library, setLibrary] = useState<AssetEntry[]>([]);
  const [chat, setChat] = useState<ChatHistory>({
    sessionId: null,
    messages: [],
    running: null,
  });
  const [variantChoice, setVariantChoice] = useState<string | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const exportingRef = useRef(false);
  const [historySize, setHistorySize] = useState({ past: 0, future: 0 });
  const [agentActivity, setAgentActivity] = useState<{
    method: string;
    at: number;
  } | null>(null);
  const [flashClipIds, setFlashClipIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const variant =
    doc?.project && variantChoice && doc.project.variants[variantChoice]
      ? variantChoice
      : (doc?.project?.defaultVariant ?? "wide");

  const undoRef = useRef<{ past: StudioLayers[]; future: StudioLayers[] }>({
    past: [],
    future: [],
  });
  // Project length that goes with a layers state, for edits that change both (ripple trims), so
  // undo/redo put the length back too.
  const durationsRef = useRef(new WeakMap<StudioLayers, number>());
  const writeChain = useRef<Promise<void>>(Promise.resolve());
  const writing = useRef(false);
  /** Bumped by each openProject call, so a slower earlier open can't overwrite a later one. */
  const openSeq = useRef(0);
  /** Agent tools waiting for the user to open their project (see waitForProject). */
  const previewWaits = useRef<PreviewWait[]>([]);
  const [previewRequest, setPreviewRequest] = useState<string | null>(null);
  const writeRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    layers: StudioLayers | null;
    slug: string | null;
  }>({
    timer: null,
    layers: null,
    slug: null,
  });

  /** The video's length before edits whose clips aren't saved yet, to go back to if they never are. */
  const unsavedLength = useRef<{ slug: string; before: number; after: number } | null>(null);
  /** Project whose last timeline edit couldn't be saved: the next payload replaces what's on screen. */
  const refusedRef = useRef<string | null>(null);
  /** The timeline without a drag's preview, and how often someone else has replaced it. */
  const settled = useRef<{ layers: StudioLayers | null; version: number }>({ layers: null, version: 0 });
  /** The version the open project started at: an edit from before it belongs to another project. */
  const projectVersion = useRef(0);
  /** Which of those versions a layers state belongs to, to notice an edit that began on an older one. */
  const versions = useRef(new WeakMap<StudioLayers, number>());
  const settle = useCallback((layers: StudioLayers) => {
    settled.current.layers = layers;
    versions.current.set(layers, settled.current.version);
  }, []);
  const isOutdated = useCallback((layers: StudioLayers) => {
    const version = versions.current.get(layers);
    return version !== undefined && version !== settled.current.version;
  }, []);
  /** Counts finished timeline saves (see fetchProject). */
  const saves = useRef(0);

  // Latest values for socket callbacks and agent tools.
  const latest = useRef({
    doc,
    loaded,
    variant,
    selection,
    assets,
  });
  useLayoutEffect(() => {
    latest.current = { doc, loaded, variant, selection, assets };
  });

  usePlayheadReset(frameStore, doc?.slug ?? null);

  // ---------------------------------------------------------------------------
  // Bundles

  const loadBundle = useCallback(
    async (slug: string, summary: BundleSummary | null) => {
      if (!summary?.hasCode) {
        setModuleError(
          summary && !summary.ok ? "The project has build errors." : null,
        );
        return;
      }
      const current = latest.current.loaded;
      if (
        current &&
        current.slug === slug &&
        current.revision >= summary.revision
      )
        return;
      try {
        const { code, revision } = await fetchStudioBundle(slug);
        if (latest.current.doc?.slug !== slug) return;
        const active = latest.current.loaded;
        if (active?.slug === slug && active.revision >= revision) return;
        const evaluated = evaluateStudioBundle(code, slug, revision);
        const next = { slug, revision, module: evaluated };
        latest.current.loaded = next;
        setLoaded(next);
        setModuleError(null);
      } catch (error) {
        setModuleError(error instanceof Error ? error.message : String(error));
      }
    },
    [],
  );

  // ---------------------------------------------------------------------------
  // Projects

  const resetHistory = useCallback(() => {
    undoRef.current = { past: [], future: [] };
    setHistorySize({ past: 0, future: 0 });
  }, []);

  const saveProject = useCallback(async (project: StudioProject) => {
    const bridge = bridgeRef.current;
    const current = latest.current.doc;
    if (!bridge || !current) return;
    latest.current.doc = { ...current, project };
    setDoc(latest.current.doc);
    try {
      await bridge.request("studio.project.write", {
        slug: current.slug,
        project,
      });
    } catch (error) {
      toast.error(
        `Couldn't save project settings: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Don't keep settings the helper refused: they'd fail every later save too.
      if (error instanceof StudioRequestError && error.code === "invalid" && latest.current.doc?.slug === current.slug) {
        latest.current.doc = { ...latest.current.doc, project: current.project };
        setDoc((previous) => (previous && previous.slug === current.slug ? { ...previous, project: current.project } : previous));
      }
    }
  }, []);

  /** Save a video length that goes with a timeline edit (whose clips are saved a moment later). */
  const saveLength = useCallback(
    (frames: number) => {
      const current = latest.current.doc;
      if (!current?.project || current.project.durationInFrames === frames) return;
      const { slug, project } = current;
      const before =
        unsavedLength.current?.slug === slug ? unsavedLength.current.before : project.durationInFrames;
      unsavedLength.current = { slug, before, after: frames };
      void saveProject({ ...project, durationInFrames: frames });
    },
    [saveProject],
  );

  /** The unsaved clips are gone: put back the length they came with, unless it changed since. */
  const revertLength = useCallback(() => {
    const length = unsavedLength.current;
    const current = latest.current.doc;
    unsavedLength.current = null;
    if (!length || !current?.project || current.slug !== length.slug) return;
    if (current.project.durationInFrames !== length.after || length.before === length.after) return;
    void saveProject({ ...current.project, durationInFrames: length.before });
  }, [saveProject]);

  /** Show what the helper sent, keeping an edit that is still on its way to disk. */
  const receive = useCallback(
    (payload: ProjectPayload & { dir?: string }) => {
      const refused = refusedRef.current === payload.slug;
      if (refused) refusedRef.current = null;
      const before = latest.current.doc;
      const next = mergePayload(before, payload, refused);
      latest.current.doc = next;
      const sameProject = before?.slug === next.slug;
      if (next.layers && (next.layers !== before?.layers || !sameProject)) {
        // The same timeline written again (say, formatted differently) isn't a new version.
        if (sameProject && sameData(next.layers, settled.current.layers)) next.layers = settled.current.layers;
        else {
          settled.current.version += 1;
          if (!sameProject) projectVersion.current = settled.current.version;
          settle(next.layers);
        }
      }
      setDoc(latest.current.doc);
      if (refused) revertLength();
      return latest.current.doc;
    },
    [revertLength, settle],
  );

  const flushWrite = useCallback(() => {
    const bridge = bridgeRef.current;
    const task = writeChain.current.then(async () => {
      const pending = writeRef.current;
      if (pending.timer) clearTimeout(pending.timer);
      pending.timer = null;
      const layers = pending.layers;
      const slug = pending.slug;
      if (!layers || !slug) return;
      const current = latest.current.doc;
      if (!bridge || !current || current.slug !== slug) return;
      pending.layers = null;
      writing.current = true;
      try {
        const result = await bridge.request<{
          layersHash: string;
          issues: ValidationIssue[];
        }>("studio.layers.write", {
          slug,
          layers,
          baseHash: current.layersHash,
        });
        refusedRef.current = null;
        saves.current += 1;
        if (!pending.layers) unsavedLength.current = null;
        if (latest.current.doc?.slug === slug) {
          latest.current.doc = {
            ...latest.current.doc,
            layersHash: result.layersHash,
            issues: result.issues,
          };
        }
        setDoc((previous) =>
          previous && previous.slug === slug
            ? {
                ...previous,
                layersHash: result.layersHash,
                issues: result.issues,
              }
            : previous,
        );
      } catch (error) {
        const code =
          error instanceof StudioRequestError ? error.code : undefined;
        toast.error(
          code === "conflict"
            ? "The agent changed the timeline at the same time. Reloaded the latest version; redo your last change."
            : code === "invalid"
              ? `That change couldn't be saved, so the timeline went back to your last saved version. ${error instanceof Error ? error.message : String(error)}`
              : `Couldn't save the timeline: ${error instanceof Error ? error.message : String(error)}`,
        );
        // Retrying can't help either of these, and an invalid timeline kept in memory would fail every
        // later save too, whatever it changes. Go back to what's on disk.
        if (code === "invalid") resetHistory();
        if (code === "conflict" || code === "invalid") {
          refusedRef.current = slug;
          try {
            const fresh = await bridge.request<OpenProjectResult>(
              "studio.project.open",
              { slug },
            );
            if (latest.current.doc?.slug === slug) {
              // Unless a change on disk already replaced the edit: what's queued now is newer.
              if (refusedRef.current === slug) pending.layers = null;
              // The clips did arrive, only the answer got lost: their length stays.
              if (JSON.stringify(fresh.layers) === JSON.stringify(layers)) unsavedLength.current = null;
              receive(fresh);
            }
          } catch {}
        } else if (!pending.layers) {
          pending.layers = layers;
          pending.slug = slug;
        }
      } finally {
        writing.current = false;
      }
    });
    writeChain.current = task;
    return task;
  }, [receive, resetHistory]);

  /** The newest build the helper announced for each project, also while another project is on screen. */
  const heardBundles = useRef(new Map<string, BundleSummary>());

  /**
   * Read a project from disk. A save that lands meanwhile makes the answer old: read it again.
   * `quick` takes the build the helper already has and does not wait for a new one: a later build arrives
   * as a studio.bundle event.
   */
  const fetchProject = useCallback(async (bridge: StudioBridge, slug: string, quick = false) => {
    for (let attempt = 1; ; attempt += 1) {
      const before = saves.current;
      const result = await bridge.request<OpenProjectResult>("studio.project.open", quick ? { slug, quick } : { slug }, 120_000);
      if (saves.current === before || attempt === 3) return result;
    }
  }, []);

  /** Let agent tools waiting for `slug` go on (error = null) or fail. */
  const settlePreviewWaits = useCallback(
    (slug: string, error: Error | null) => {
      const settled = previewWaits.current.filter((w) => w.slug === slug);
      if (settled.length === 0) return;
      previewWaits.current = previewWaits.current.filter((w) => w.slug !== slug);
      setPreviewRequest(previewWaits.current[0]?.slug ?? null);
      for (const wait of settled) {
        clearTimeout(wait.timer);
        if (error) wait.reject(error);
        else wait.resolve();
      }
    },
    [],
  );

  const openProject = useCallback(
    async (slug: string) => {
      const bridge = bridgeRef.current;
      if (!bridge) return;
      // Only the latest open may land.
      const seq = ++openSeq.current;
      await flushWrite();
      if (writeRef.current.layers || seq !== openSeq.current) return;
      setOpening(true);
      try {
        const result = await fetchProject(bridge, slug, true);
        // The project on screen could still be edited while this one was opening: save that first.
        while (writeRef.current.layers && seq === openSeq.current && latest.current.doc?.slug !== slug) {
          const unsaved = writeRef.current.layers;
          await flushWrite();
          if (writeRef.current.layers === unsaved) return;
        }
        if (seq !== openSeq.current) return;
        const isNewProject = latest.current.doc?.slug !== slug;
        // The build that started behind a quick answer can finish before this project is on screen.
        const heard = heardBundles.current.get(slug);
        const summary = heard && heard.builtAt > result.bundle.builtAt ? heard : result.bundle;
        receive(result);
        setBundle(summary);
        setAssets(result.assets);
        setChat(result.chat);
        if (isNewProject) {
          setVariantChoice(null);
          forgetDecodedAudio();
          setSelection([]);
          setLoaded(null);
          setModuleError(null);
          resetHistory();
          frameStore.set(0);
        }
        writeLastProject(slug);
        await loadBundle(slug, summary);
        if (seq === openSeq.current) settlePreviewWaits(slug, null);
        void bridge
          .request<{ assets: AssetEntry[]; library: AssetEntry[] }>(
            "studio.assets.list",
            { slug },
          )
          .then((value) => setLibrary(value.library))
          .catch(() => undefined);
      } catch (error) {
        toast.error(
          `Couldn't open the project: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        if (seq === openSeq.current) setOpening(false);
      }
    },
    [fetchProject, flushWrite, frameStore, loadBundle, receive, resetHistory, settlePreviewWaits],
  );

  /**
   * An agent tool needs `slug` on screen. Ask the user (banner) instead of switching away
   * from what they're doing; resolves once they open it.
   */
  const waitForProject = useCallback(
    (slug: string) => {
      if (latest.current.doc?.slug === slug) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const wait: PreviewWait = {
          slug,
          resolve,
          reject,
          timer: setTimeout(() => {
            previewWaits.current = previewWaits.current.filter((w) => w !== wait);
            setPreviewRequest(previewWaits.current[0]?.slug ?? null);
            reject(
              new Error(
                `The user is working on another project and didn't open "${slug}" (they were asked). ` +
                  "Keep working on the files, and ask them to open the project when you need to see it.",
              ),
            );
          }, PREVIEW_WAIT_MS),
        };
        previewWaits.current = [...previewWaits.current, wait];
        setPreviewRequest(previewWaits.current[0].slug);
      });
    },
    [],
  );

  /** "Not now" on the banner. */
  const declinePreviewRequest = useCallback(() => {
    const slug = previewWaits.current[0]?.slug;
    if (slug)
      settlePreviewWaits(
        slug,
        new Error(
          `The user chose to stay on the project they're working on instead of opening "${slug}". ` +
            "Keep working on the files, and ask them to open the project when you need to see it.",
        ),
      );
  }, [settlePreviewWaits]);

  /** Re-read the open project from disk (waits for the helper's current build). */
  const syncProject = useCallback(async () => {
    const bridge = bridgeRef.current;
    const current = latest.current.doc;
    if (!bridge || !current) return;
    const seq = openSeq.current;
    await flushWrite();
    const result = await fetchProject(bridge, current.slug);
    // The user opened another project while this one was building: don't switch back.
    if (seq !== openSeq.current || latest.current.doc?.slug !== current.slug)
      return;
    receive(result);
    setBundle(result.bundle);
    await loadBundle(current.slug, result.bundle);
  }, [fetchProject, flushWrite, loadBundle, receive]);

  const createProject = useCallback(
    async (name: string, options: { vertical?: boolean; folderDate?: string } = {}) => {
      const bridge = bridgeRef.current;
      if (!bridge) return;
      try {
        const variants = options.vertical
          ? {
              mobile: { width: 1080, height: 1920 },
              wide: { width: 1920, height: 1080 },
            }
          : undefined;
        const created = await bridge.request<{ slug: string }>(
          "studio.projects.create",
          { name, variants, folderDate: options.folderDate },
        );
        await openProject(created.slug);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [openProject],
  );

  /** Delete a project and its files from disk. Leaves it first if it's the open one. */
  const deleteProject = useCallback(
    async (slug: string, preferredNext?: string) => {
      const bridge = bridgeRef.current;
      if (!bridge) return false;
      const isOpen = latest.current.doc?.slug === slug;
      if (isOpen && chat.running) {
        toast.error("The agent is working on this project. Stop it first.");
        return false;
      }
      try {
        if (isOpen) {
          // Switch away first so the preview lets go of the project's files.
          const next = projects.find(project => project.slug === preferredNext && project.slug !== slug) ?? projects.find((project) => project.slug !== slug);
          if (next) await openProject(next.slug);
          if (latest.current.doc?.slug === slug) {
            await flushWrite();
            latest.current.doc = null;
            setDoc(null);
            setBundle(null);
            setLoaded(null);
            setAssets([]);
            setChat({ sessionId: null, messages: [], running: null });
            setSelection([]);
            resetHistory();
          }
        }
        const result = await bridge.request<{ bytes: number }>(
          "studio.projects.delete",
          { slug },
          60_000,
        );
        toast.success(
          result.bytes > 0
            ? `Project deleted. Freed ${formatBytes(result.bytes)}.`
            : "Project deleted.",
        );
        return true;
      } catch (error) {
        toast.error(
          `Couldn't delete the project: ${error instanceof Error ? error.message : String(error)}`,
        );
        return false;
      }
    },
    [chat.running, flushWrite, openProject, projects, resetHistory],
  );

  const refreshAssets = useCallback(async () => {
    const bridge = bridgeRef.current;
    const slug = latest.current.doc?.slug;
    if (!bridge || !slug) return;
    try {
      const result = await bridge.request<{
        assets: AssetEntry[];
        library: AssetEntry[];
      }>("studio.assets.list", { slug });
      if (latest.current.doc?.slug !== slug) return;
      setAssets(result.assets);
      setLibrary(result.library);
    } catch {}
  }, []);

  // ---------------------------------------------------------------------------
  // Layer edits (timeline + inspector)

  const scheduleWrite = useCallback(
    (slug: string, layers: StudioLayers) => {
      const pending = writeRef.current;
      pending.layers = layers;
      pending.slug = slug;
      if (pending.timer) clearTimeout(pending.timer);
      pending.timer = setTimeout(() => void flushWrite(), WRITE_DEBOUNCE_MS);
    },
    [flushWrite],
  );

  /** Show layers without saving (during a drag). */
  const previewLayers = useCallback((preview: StudioLayers) => {
    // A cancelled drag puts back the layers it started from, which can be older than the agent's.
    const layers = (isOutdated(preview) && settled.current.layers) || preview;
    setDoc((previous) => (previous ? { ...previous, layers } : previous));
  }, [isOutdated]);

  /**
   * Save layers as one undo step. `base` = the layers before the gesture. `rest` = the same edit with
   * everything after it moved too, offered to the user (see rippleTrimEnd).
   */
  const commitLayers = useCallback(
    function commit(
      edited: StudioLayers,
      base?: StudioLayers,
      durationInFrames?: number,
      rest?: { layers: StudioLayers; delta: number },
    ) {
      const current = latest.current.doc;
      if (!current?.layers) return;
      let before = base ?? current.layers;
      let layers = edited;
      if (before === layers) return;
      if (isOutdated(before) && settled.current.layers) {
        // The agent changed the timeline during this edit: put the edit on top of its version.
        const theirs = settled.current.layers;
        const otherProject = (versions.current.get(before) ?? 0) < projectVersion.current;
        const rebased =
          durationInFrames === undefined && !otherProject ? rebaseEdit(before, edited, theirs) : null;
        if (!rebased || rebased === theirs) {
          setDoc((previous) => (previous ? { ...previous, layers: theirs } : previous));
          latest.current.doc = { ...current, layers: theirs };
          if (!rebased)
            toast.message(
              otherProject
                ? "Another project opened while you were editing, so your change wasn't applied."
                : "The agent changed the timeline while you were editing, so your change wasn't applied. Try it again.",
            );
          return;
        }
        before = theirs;
        layers = rebased;
        rest = undefined;
      }
      if (
        durationInFrames !== undefined &&
        current.project &&
        durationInFrames !== current.project.durationInFrames
      ) {
        durationsRef.current.set(before, current.project.durationInFrames);
        durationsRef.current.set(layers, durationInFrames);
        saveLength(durationInFrames);
      }
      const history = undoRef.current;
      history.past = [...history.past, before].slice(-UNDO_LIMIT);
      history.future = [];
      setHistorySize({ past: history.past.length, future: 0 });
      setDoc((previous) => (previous ? { ...previous, layers } : previous));
      latest.current.doc = { ...(latest.current.doc ?? current), layers };
      settle(layers);
      scheduleWrite(current.slug, layers);
      if (rest) {
        toast.message("Only this clip was trimmed.", {
          id: "trim-rest",
          action: {
            label: "Move the rest too",
            onClick: () => {
              const frames = latest.current.doc?.project?.durationInFrames;
              if (settled.current.layers === layers && frames)
                commit(rest.layers, layers, Math.max(1, frames + rest.delta));
              else toast.message("The timeline changed since that trim. Trim the clip again.");
            },
          },
        });
      } else toast.dismiss("trim-rest");
    },
    [isOutdated, scheduleWrite, saveLength, settle],
  );

  /** After undo/redo: if that state came with its own project length, put it back. */
  const restoreDuration = useCallback(
    (layers: StudioLayers) => {
      const duration = durationsRef.current.get(layers);
      if (duration !== undefined) saveLength(duration);
    },
    [saveLength],
  );

  const undo = useCallback(() => {
    const current = latest.current.doc;
    const history = undoRef.current;
    const previous = history.past[history.past.length - 1];
    if (!current?.layers || !previous) return;
    history.past = history.past.slice(0, -1);
    history.future = [current.layers, ...history.future].slice(0, UNDO_LIMIT);
    setHistorySize({
      past: history.past.length,
      future: history.future.length,
    });
    setDoc({ ...current, layers: previous });
    latest.current.doc = { ...current, layers: previous };
    settle(previous);
    scheduleWrite(current.slug, previous);
    restoreDuration(previous);
  }, [scheduleWrite, restoreDuration, settle]);

  const redo = useCallback(() => {
    const current = latest.current.doc;
    const history = undoRef.current;
    const next = history.future[0];
    if (!current?.layers || !next) return;
    history.future = history.future.slice(1);
    history.past = [...history.past, current.layers].slice(-UNDO_LIMIT);
    setHistorySize({
      past: history.past.length,
      future: history.future.length,
    });
    setDoc({ ...current, layers: next });
    latest.current.doc = { ...current, layers: next };
    settle(next);
    scheduleWrite(current.slug, next);
    restoreDuration(next);
  }, [scheduleWrite, restoreDuration, settle]);

  // ---------------------------------------------------------------------------
  // Chat

  const sendChat = useCallback(
    async (
      text: string,
      extra: {
        attachments?: string[];
        references?: ChatReference[];
        /** The agent to answer (left out for helpers that can't switch). */
        agent?: string;
        /** The agent's model (left out for its default). */
        model?: string;
        /** The agent's thinking level (left out for its default). */
        effort?: string;
        /** The pencil's strokes, described (helpers with the "drawing" feature). */
        drawing?: string;
        newVideo?: NewVideoRequest;
        sourceSlug?: string;
      } = {},
    ) => {
      const bridge = bridgeRef.current;
      const current = latest.current.doc;
      if (!bridge || !current) {
        if (extra.newVideo) throw new Error("Connect the helper and open the intended video before submitting.");
        return;
      }
      if (extra.newVideo && extra.sourceSlug && current.slug !== extra.sourceSlug) throw new Error("The video changed before submission. Return to the intended video and try again.");
      const context = {
        variant: latest.current.variant,
        playheadFrame: frameStore.get(),
        fps: current.project?.fps ?? 30,
        selectedClipIds: [...latest.current.selection],
        attachments: extra.attachments ?? [],
        references: extra.references ?? [],
        ...(extra.drawing ? { drawing: extra.drawing } : {}),
      };
      await flushWrite();
      try {
        const result = await bridge.request<{ slug?: string }>(extra.newVideo ? "studio.chat.send_video" : "studio.chat.send", {
          slug: current.slug,
          text,
          agent: extra.agent,
          ...(extra.model ? { model: extra.model } : {}),
          ...(extra.effort ? { effort: extra.effort } : {}),
          context,
          ...(extra.newVideo ? { newVideo: extra.newVideo } : {}),
        }, extra.newVideo ? 600_000 : undefined);
        if (extra.newVideo && result?.slug && result.slug !== current.slug && latest.current.doc?.slug === current.slug) await openProject(result.slug);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
        throw error;
      }
    },
    [flushWrite, frameStore, openProject],
  );

  const queueAction = useCallback(
    async (
      method:
        | "studio.chat.queue.edit"
        | "studio.chat.queue.remove"
        | "studio.chat.queue.now",
      messageId: string,
      text?: string,
    ) => {
      const bridge = bridgeRef.current;
      const current = latest.current.doc;
      if (!bridge || !current) return;
      try {
        await bridge.request(method, { slug: current.slug, messageId, text });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [],
  );
  const editQueued = useCallback(
    (messageId: string, text: string) =>
      queueAction("studio.chat.queue.edit", messageId, text),
    [queueAction],
  );
  const removeQueued = useCallback(
    (messageId: string) => queueAction("studio.chat.queue.remove", messageId),
    [queueAction],
  );
  const runQueuedNow = useCallback(
    (messageId: string) => queueAction("studio.chat.queue.now", messageId),
    [queueAction],
  );

  const cancelChat = useCallback(async () => {
    const bridge = bridgeRef.current;
    const current = latest.current.doc;
    if (!bridge || !current) return;
    await bridge
      .request("studio.chat.cancel", { slug: current.slug })
      .catch(() => undefined);
  }, []);

  const resetChat = useCallback(async () => {
    const bridge = bridgeRef.current;
    const current = latest.current.doc;
    if (!bridge || !current) return;
    await bridge
      .request("studio.chat.reset", { slug: current.slug })
      .catch(() => undefined);
  }, []);

  // ---------------------------------------------------------------------------
  // Agent tools (the agent's MCP calls that need the page)

  const toolContext = useRef<StudioToolContext | null>(null);
  useLayoutEffect(() => {
    toolContext.current = {
      getDoc: () => latest.current.doc,
      getModule: () => latest.current.loaded,
      getVariant: () => latest.current.variant,
      getSelection: () => latest.current.selection,
      frameStore,
      previewPerf,
      getPlayer: () => playerRef.current,
      setSelection,
      setVariant: setVariantChoice,
      openProject,
      waitForProject,
      syncProject,
      setExportJob,
      bridge: () => bridgeRef.current,
      applyToolLayers: async (layers, base) => {
        const current = latest.current.doc;
        if (!current || current.slug !== base.slug || current.layers !== base.layers || current.projectHash !== base.projectHash || current.layersHash !== base.layersHash)
          throw new Error("The project changed during processing. The edit was not applied. Retry on the current clip.");
        commitLayers(layers, current.layers!);
        await flushWrite();
        if (writeRef.current.layers || latest.current.doc?.slug !== base.slug || latest.current.doc.layers !== layers)
          throw new Error("The edit could not be confirmed on disk, or the project changed during save. Check the timeline before retrying; Undo can restore the last edit.");
      },
    };
  }, [frameStore, previewPerf, openProject, syncProject, waitForProject, commitLayers, flushWrite]);

  // ---------------------------------------------------------------------------
  // Connection

  useEffect(() => {
    const bridge = new StudioBridge(
      () => {
        const current = latest.current.doc;
        return {
          appVersion: APP_VERSION,
          activeProject: current?.slug ?? null,
          projectName: current?.project?.name ?? null,
          variant: latest.current.variant,
          fps: current?.project?.fps ?? null,
          playheadFrame: frameStore.get(),
          selectedClipIds: latest.current.selection,
          exporting: exportingRef.current,
        };
      },
      async (method, params) => {
        const context = toolContext.current;
        if (!context) throw new Error("The studio page is still loading.");
        setAgentActivity({ method, at: Date.now() });
        return runStudioTool(method, params, context);
      },
    );
    bridgeRef.current = bridge;
    const offStatus = bridge.onStatus(setStatus);
    const offs = [
      bridge.on("studio.projects", (data) => {
        const list = (data as { projects?: ProjectSummary[] })?.projects;
        if (Array.isArray(list)) setProjects(list);
      }),
      bridge.on("studio.project", (data) => {
        const payload = data as ProjectPayload;
        const current = latest.current.doc;
        if (!current || payload.slug !== current.slug) return;
        if (
          payload.layersHash === current.layersHash &&
          payload.projectHash === current.projectHash &&
          refusedRef.current !== payload.slug
        ) {
          setDoc((previous) =>
            previous
              ? { ...previous, issues: payload.issues, scenes: payload.scenes }
              : previous,
          );
          return;
        }
        const pending = writeRef.current;
        if (
          pending.layers &&
          pending.slug === payload.slug &&
          (payload.layersHash !== current.layersHash || refusedRef.current === payload.slug)
        ) {
          // Someone else (the agent) wrote layers.json while a hand edit was queued: disk wins.
          if (pending.timer) clearTimeout(pending.timer);
          pending.timer = null;
          pending.layers = null;
          refusedRef.current = payload.slug;
          toast.message(
            "The agent updated the timeline; your last unsaved change was replaced.",
          );
        }
        const next = receive(payload);
        // Flash clips that just appeared or changed (the agent's edits).
        if (current.layers && next.layers && next.layers !== current.layers) {
          const before = new Map<string, string>();
          for (const track of current.layers.tracks)
            for (const clip of track.clips)
              before.set(clip.id, JSON.stringify(clip));
          const changed = new Set<string>();
          for (const track of next.layers.tracks) {
            for (const clip of track.clips)
              if (before.get(clip.id) !== JSON.stringify(clip))
                changed.add(clip.id);
          }
          if (changed.size > 0 && changed.size < 200) {
            setFlashClipIds(changed);
            if (flashTimer.current) clearTimeout(flashTimer.current);
            flashTimer.current = setTimeout(
              () => setFlashClipIds(new Set()),
              1600,
            );
          }
        }
      }),
      bridge.on("studio.bundle", (data) => {
        const summary = data as BundleSummary;
        heardBundles.current.set(summary.slug, summary);
        if (summary.slug !== latest.current.doc?.slug) return;
        setBundle(summary);
        void loadBundle(summary.slug, summary);
      }),
      bridge.on("studio.assets", (data) => {
        if ((data as { slug?: string })?.slug === latest.current.doc?.slug)
          void refreshAssets();
      }),
      bridge.on("studio.library", () => void refreshAssets()),
      bridge.on("studio.open", (data) => {
        // An agent created a project. Follow it from the project its chat was in; anywhere else the
        // user is working on something of their own, so offer it instead of switching.
        const { slug, from } = data as { slug?: string; from?: string | null };
        if (!slug) return;
        const current = latest.current.doc?.slug;
        if (!current || !from || current === from) {
          void openProject(slug);
          return;
        }
        toast.message(`The agent created the project "${slug}".`, {
          action: { label: "Open", onClick: () => void openProject(slug) },
        });
      }),
      bridge.on("studio.chat", (data) => {
        const record = data as Record<string, unknown>;
        if (record.slug !== latest.current.doc?.slug) return;
        if (record.kind === "reload") {
          // The conversation moved between projects (the agent created a new one mid-turn).
          void bridge
            .request<ChatHistory>("studio.chat.history", { slug: record.slug })
            .then((history) => {
              if (latest.current.doc?.slug === record.slug) setChat(history);
            })
            .catch(() => undefined);
          return;
        }
        setChat((previous) => applyChatEvent(previous, record));
      }),
      bridge.on("studio.render", (data) => {
        const record = data as {
          slug: string;
          variant: string;
          stage?: string;
          progress?: number;
          message?: string;
          path?: string;
        };
        setExportJob({
          slug: record.slug,
          variant: record.variant,
          stage: (record.stage as ExportJob["stage"]) ?? "rendering",
          progress: record.progress ?? 0,
          message: record.message,
          path: record.path,
          where: "local",
        });
      }),
    ];
    bridge.connect();
    return () => {
      offStatus();
      for (const off of offs) off();
      // Client-side navigation does not fire beforeunload. Finish the save
      // before closing the socket, including a save already in progress.
      void flushWrite().finally(() => {
        bridge.close();
        if (bridgeRef.current === bridge) bridgeRef.current = null;
      });
    };
  }, [flushWrite, frameStore, loadBundle, openProject, receive, refreshAssets]);

  // On connect: load info, then the last project.
  useEffect(() => {
    if (status !== "connected") return;
    const bridge = bridgeRef.current;
    if (!bridge) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await bridge.request<StudioInfo>("studio.info");
        if (cancelled) return;
        setInfo(result);
        setProjects(result.projects);
        const current = latest.current.doc?.slug;
        const linked = new URLSearchParams(window.location.search).get("project");
        const wanted = current ?? linked ?? readLastProject();
        if (!current && linked && !result.projects.some(project => project.slug === linked)) {
          throw new Error(`Project "${linked}" is not in this local workspace. Start the helper with the workspace that contains this project.`);
        }
        const target =
          result.projects.find((project) => project.slug === wanted)?.slug ??
          result.projects[0]?.slug ??
          null;
        if (target) await openProject(target);
      } catch (error) {
        if (!cancelled)
          toast.error(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, openProject]);

  // Keep the bridge's session (active project, variant, selection) current.
  const slug = doc?.slug ?? null;
  const projectName = doc?.project?.name ?? null;
  // The helper renders the others itself. The app asks before it quits during one of these.
  const exportingHere = exportJob?.where === "browser" && !["done", "error", "cancelled"].includes(exportJob.stage);
  useEffect(() => {
    exportingRef.current = exportingHere;
    if (status !== "connected") return;
    const timer = setTimeout(() => bridgeRef.current?.sendHello(), 150);
    return () => clearTimeout(timer);
  }, [status, slug, projectName, variant, selection, exportingHere]);

  // Save pending edits before the tab closes.
  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => {
      if (writeRef.current.layers || writing.current) {
        event.preventDefault();
        event.returnValue = "";
        void flushWrite();
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [flushWrite]);

  const reconnect = useCallback(() => bridgeRef.current?.connect(), []);
  const getBridge = useCallback(() => bridgeRef.current, []);
  const getDoc = useCallback(() => latest.current.doc, []);

  return {
    frameStore,
    playerRef,
    getBridge,
    getDoc,
    status,
    info,
    projects,
    doc,
    opening,
    bundle,
    loaded,
    moduleError,
    assets,
    library,
    chat,
    variant,
    setVariant: setVariantChoice,
    selection,
    setSelection,
    exportJob,
    setExportJob,
    canUndo: historySize.past > 0,
    canRedo: historySize.future > 0,
    agentActivity,
    flashClipIds,
    toolContext,
    previewPerf,
    openProject,
    syncProject,
    previewRequest,
    declinePreviewRequest,
    createProject,
    deleteProject,
    refreshAssets,
    previewLayers,
    commitLayers,
    undo,
    redo,
    saveProject,
    sendChat,
    editQueued,
    removeQueued,
    runQueuedNow,
    cancelChat,
    resetChat,
    reconnect,
    flushWrite,
    flushCut: async () => {
      await flushWrite();
      if (writeRef.current.layers) throw new Error("Save the current timeline before creating a cut.");
    },
  };
}

export type StudioController = ReturnType<typeof useStudioController>;
