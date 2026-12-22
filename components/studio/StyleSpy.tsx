"use client";

import { ChoiceSelect } from "@/components/ui/choice-select";
import { TooltipHint } from "@/components/ui/tooltip";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Flame, Link2, ScanEye, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SpeechTextarea } from "@/components/studio/SpeakButton";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ViralDiscovery, type ViralSearchState } from "@/components/studio/style-spy/ViralDiscovery";
import { ViralPreview } from "@/components/studio/style-spy/ViralPreview";
import { MakeMyVersionPanel } from "@/components/studio/style-spy/MakeMyVersionPanel";
import type { StudioBridge } from "@/lib/studio/bridge";
import { studioFileUrl } from "@/lib/studio/bundle";
import { uploadToProject } from "@/lib/studio/export";
import {
  buildMakeMyVersionPrompt,
  parseCompactCount,
  type AdaptationSelection,
  type MonidAuthStatus,
  type ReferenceRecipeSummary,
  type ViralSearchResult,
  type ViralVideoItem,
} from "@/lib/studio/style-spy";
import type { AssetEntry } from "@/lib/studio/types";

// Mirrors ReferenceJob in packages/agentcut/src/studio/references.ts.
interface ReferenceJob {
  id: string;
  slug: string;
  url: string | null;
  browser: string | null;
  stage: "setup" | "downloading" | "frames" | "ready" | "failed";
  progress: number | null;
  detail?: string;
  path?: string;
  dir?: string;
  error?: { code: string; message: string };
}

type StyleSpyModeTab = "paste" | "viral";

const BROWSERS: Record<string, string> = {
  chrome: "Chrome",
  brave: "Brave",
  edge: "Edge",
  firefox: "Firefox",
  safari: "Safari",
};

const DOMAINS = ["instagram.com", "tiktok.com", "youtube.com", "youtu.be", "x.com", "twitter.com"];

const INITIAL_SEARCH_STATE: ViralSearchState = {
  query: "",
  sortBy: "most-liked",
  postedWithin: "any",
  minViewsText: "",
  maxFollowersText: "",
  searching: false,
  error: "",
  errorCode: "",
  result: null,
};

function referenceUrl(raw: string) {
  try {
    const url = new URL(raw.trim());
    const ok =
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      DOMAINS.some(
        (d) => url.hostname === d || url.hostname.endsWith(`.${d}`),
      );
    return ok ? url.href : null;
  } catch {
    return null;
  }
}

function stageLabel(job: ReferenceJob) {
  if (job.stage === "setup") return job.detail ?? "Getting ready…";
  if (job.stage === "downloading")
    return `Downloading… ${Math.round((job.progress ?? 0) * 100)}%`;
  if (job.stage === "frames") return "Preparing frames for your agent…";
  return "";
}

export function StyleSpyTab({ onClick }: { onClick(): void }) {
  return (
    <TooltipHint content="Style Spy">
      <Button variant="plain"
        type="button"
        onClick={onClick}
        aria-label="Open Style Spy"
        className="flex w-7 flex-col items-center gap-2 rounded-r-lg border border-l-0 border-brand/70 bg-background py-2.5 text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
      >
        <ScanEye className="size-3.5 text-brand" />
        <span className="text-[10px] font-black tracking-wider uppercase [writing-mode:vertical-rl]">
          Style Spy
        </span>
      </Button>
    </TooltipHint>
  );
}

export function StyleSpy({
  open,
  onOpenChange,
  slug,
  assets,
  blank,
  disabled,
  running,
  getBridge,
  onSend,
  agent,
  model,
  effort,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  slug: string;
  assets: AssetEntry[];
  /** No clips and no media of the user's own: Style Spy builds a new video instead of restyling. */
  blank: boolean;
  disabled: boolean;
  running: boolean;
  getBridge(): StudioBridge | null;
  onSend(text: string): Promise<void>;
  agent?: string | null;
  model?: string | null;
  effort?: string | null;
}) {
  const [activeTab, setActiveTab] = useState<StyleSpyModeTab>("paste");

  // Paste-a-link tab state (preserved across tab switches)
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [topic, setTopic] = useState("");
  // "style" borrows the editing style for the user's own video; "clone" rebuilds the reference itself.
  const [mode, setMode] = useState<"style" | "clone">("style");
  const [hasRights, setHasRights] = useState(false);
  const [dictatingTopic, setDictatingTopic] = useState(false);
  const [dictatingNotes, setDictatingNotes] = useState(false);
  const [selected, setSelected] = useState("");
  const [job, setJob] = useState<ReferenceJob | null>(null);
  const [browsers, setBrowsers] = useState<string[]>([]);
  const [browser, setBrowser] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // "Copy this style" pressed while the reference is still coming in: send it once it's ready.
  const applyOnReady = useRef(false);

  // What's viral tab state (preserved across tab switches within the current session)
  const [monidAuth, setMonidAuth] = useState<MonidAuthStatus | null>(null);
  const [monidConnectingAction, setMonidConnectingAction] = useState(false);
  const [monidAuthorizeUrl, setMonidAuthorizeUrl] = useState<string | null>(null);
  const [monidDisconnecting, setMonidDisconnecting] = useState(false);
  const [searchState, setSearchState] = useState<ViralSearchState>(INITIAL_SEARCH_STATE);
  const activeSearchIdRef = useRef<string | null>(null);

  const [previewVideo, setPreviewVideo] = useState<ViralVideoItem | null>(null);
  const [adaptVideo, setAdaptVideo] = useState<ViralVideoItem | null>(null);
  const [adaptJob, setAdaptJob] = useState<ReferenceJob | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [recipe, setRecipe] = useState<ReferenceRecipeSummary | null>(null);
  const [recipePath, setRecipePath] = useState<string | null>(null);
  const [adaptSubmitting, setAdaptSubmitting] = useState(false);
  const activeAnalysisRef = useRef<string | null>(null);

  const references = assets
    .filter(
      (a) => a.kind === "video" && a.path.startsWith("assets/references/"),
    )
    .sort((a, b) => a.updatedAt - b.updatedAt);
  const preview =
    references.find((a) => a.path === selected) ??
    (selected ? undefined : references.at(-1));
  const working =
    job !== null && job.stage !== "ready" && job.stage !== "failed";
  const locked = disabled || busy || working;
  const clone = mode === "clone";
  const needsTopic = !clone && blank && !topic.trim();
  const pendingUrl = referenceUrl(url);
  const newLink = pendingUrl !== null && pendingUrl !== job?.url;
  const canRetryWithLogin =
    job?.stage === "failed" &&
    job.url !== null &&
    (job.error?.code === "login_required" || job.error?.code === "cookies");
  const browserChoices = browsers.length ? browsers : Object.keys(BROWSERS);
  const chosenBrowser = browserChoices.includes(browser)
    ? browser
    : browserChoices[0];
  const isViralTab = activeTab === "viral";

  async function triggerRecipeAnalysis(referencePath: string, force = false) {
    const bridge = getBridge();
    if (!bridge) {
      setAnalysisError("The studio helper isn't connected.");
      return;
    }
    const token = crypto.randomUUID();
    activeAnalysisRef.current = token;
    setAnalyzing(true);
    setAnalysisError("");
    setRecipe(null);
    setRecipePath(null);
    try {
      const result = await bridge.request<{
        recipe: ReferenceRecipeSummary;
        recipePath: string;
      }>("studio.reference.analyze", { slug, path: referencePath, transcribe: true, force, agent, model, effort }, 10 * 60_000);
      if (activeAnalysisRef.current !== token) return;
      setRecipe(result.recipe);
      setRecipePath(result.recipePath);
    } catch (e) {
      if (activeAnalysisRef.current !== token) return;
      setAnalysisError(e instanceof Error ? e.message : String(e));
    } finally {
      if (activeAnalysisRef.current === token) setAnalyzing(false);
    }
  }

  const onReference = useEffectEvent((next: ReferenceJob) => {
    if (next.slug !== slug) return;
    if (job && next.id === job.id) {
      setJob(next);
      if (next.stage === "failed" && applyOnReady.current) {
        applyOnReady.current = false;
        // The dialog closed on "Copy this style": bring it back to show why.
        onOpenChange(true);
      }
      if (next.stage === "ready" && next.path) {
        setSelected(next.path);
        if (applyOnReady.current) {
          applyOnReady.current = false;
          void apply(next.path);
        }
      }
    }
    if (adaptJob && next.id === adaptJob.id) {
      setAdaptJob(next);
      if (next.stage === "ready" && next.path) {
        setSelected(next.path);
        void triggerRecipeAnalysis(next.path);
      }
    }
  });

  const onMonidEvent = useEffectEvent((next: MonidAuthStatus) => {
    setMonidAuth(next);
    if (next.connected || !next.connecting) {
      setMonidConnectingAction(false);
      setMonidAuthorizeUrl(null);
    }
  });

  useEffect(() => {
    const bridge = getBridge();
    if (!bridge) return;
    const offRef = bridge.on("studio.reference", (data) =>
      onReference(data as ReferenceJob),
    );
    const offMonid = bridge.on("studio.monid", (data) =>
      onMonidEvent(data as MonidAuthStatus),
    );
    return () => {
      offRef();
      offMonid();
    };
  }, [getBridge]);

  // Which browsers have a login to offer, any import still running (after a page reload),
  // and Monid OAuth connection status.
  useEffect(() => {
    const bridge = getBridge();
    if (!bridge || disabled) return;
    let cancelled = false;
    bridge
      .request<{ jobs?: ReferenceJob[]; browsers?: string[] }>(
        "studio.reference.jobs",
        { slug },
      )
      .then((result) => {
        if (cancelled) return;
        setBrowsers(result.browsers ?? []);
        const active = result.jobs?.find(
          (j) => j.stage !== "ready" && j.stage !== "failed",
        );
        if (active) setJob((current) => current ?? active);
      })
      .catch(() => undefined);

    bridge
      .request<MonidAuthStatus>("studio.monid.status", {})
      .then((status) => {
        if (!cancelled) setMonidAuth(status);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [getBridge, slug, disabled]);

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && activeSearchIdRef.current) {
      // Stop local polling and ignore stale search results when modal closes mid-search.
      const id = activeSearchIdRef.current;
      activeSearchIdRef.current = null;
      setSearchState((s) => (s.searching ? { ...s, searching: false } : s));
      void getBridge()?.request("studio.monid.searchCancel", { searchId: id }).catch(() => undefined);
    }
    onOpenChange(nextOpen);
  }

  // ---------------------------------------------------------------------------
  // Paste a link handlers (preserved)

  async function start(method: string, params: Record<string, unknown>) {
    const bridge = getBridge();
    if (!bridge) throw new Error("The studio helper isn't connected.");
    setJob(await bridge.request<ReferenceJob>(method, { slug, ...params }));
  }

  async function importUrl(raw: string, thenApply = false) {
    setError("");
    setNotice("");
    const source = referenceUrl(raw);
    if (!source) {
      setError("Paste an HTTPS video link from Instagram, TikTok, YouTube, or X.");
      return;
    }
    setBusy(true);
    try {
      applyOnReady.current = thenApply;
      await start("studio.reference.import", { url: source });
    } catch (e) {
      if (applyOnReady.current) onOpenChange(true);
      applyOnReady.current = false;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function retry(withLogin: boolean) {
    if (!job) return;
    setError("");
    setBusy(true);
    try {
      await start("studio.reference.import", {
        id: job.id,
        ...(withLogin ? { browser: chosenBrowser } : {}),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    setError("");
    setNotice("");
    if (
      !/\.(mp4|webm|mov|m4v)$/i.test(file.name) ||
      file.size > 200 * 1024 * 1024
    ) {
      setError("Use an MP4, WebM, MOV, or M4V video under 200 MB.");
      return;
    }
    setBusy(true);
    try {
      const path = await uploadToProject(
        slug,
        `assets/references/${crypto.randomUUID()}/video.${file.name.split(".").pop()!.toLowerCase()}`,
        file,
      );
      setSelected(path);
      setHasRights(false);
      // Frames for the agent, like an imported link.
      await start("studio.reference.prepare", { path });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply(path: string) {
    setBusy(true);
    setError("");
    try {
      const dir = path.slice(0, path.lastIndexOf("/"));
      const extra = notes.trim();
      const analyze = `Follow references/style-spy.md: analyze ${dir} (reference.json, the frames and a transcript; if reference.json is missing or has no "events" field, call agentcut_import_reference with this path first), write the recipe`;
      const copy =
        "its layouts and when they switch (split screens, full-screen cards, what fills each part), cut rhythm, captions and how they animate, every motion graphic and how it enters, transitions, zooms, color and effects";
      await onSend(
        clone
          ? `Style Spy: clone the reference video ${JSON.stringify(path)}: rebuild it as this project so it matches the original and every drawn layer is editable. I have the right to use this video. Follow references/style-spy.md (Import and Measure; if reference.json is missing or has no "events" field, call agentcut_import_reference with this path first), then references/style-spy-clone.md. Tell me first which shots you will rebuild and which stay original footage.${extra ? ` Also: ${extra}` : ""}`
          : blank
          ? `Style Spy: my project is empty, so make a new video in the editing style of the reference video ${JSON.stringify(path)}. It's about: ${topic.trim()}. ${analyze}, then follow "Empty project": write the script for my topic and build ${copy}, with placeholders where it needs footage I haven't given you. Tell me exactly what to send to replace each placeholder.${extra ? ` Also: ${extra}` : ""}`
          : `Style Spy: copy the editing style of the reference video ${JSON.stringify(path)} onto my video. ${analyze}, back up my edit, then apply it. Copy ${copy}, using my own footage, words and brand. Tell me what you couldn't match with my material.${extra ? ` Also: ${extra}` : ""}`,
      );
    } catch {
      setError("Could not send your request. Please try again.");
      onOpenChange(true);
    } finally {
      setBusy(false);
    }
  }

  // Closes right away; the request goes out in the background (after the import, if one is still
  // running) and the dialog reopens with the error if it fails.
  function copyStyle() {
    if (dictatingTopic || dictatingNotes) return;
    setNotice("");
    if (newLink) void importUrl(url, true);
    else if (working) applyOnReady.current = true;
    else if (preview) void apply(preview.path);
    else return;
    onOpenChange(false);
  }

  // ---------------------------------------------------------------------------
  // What's viral handlers

  async function connectMonid() {
    const bridge = getBridge();
    if (!bridge) return;
    setMonidConnectingAction(true);
    setMonidAuthorizeUrl(null);
    // Open a tab synchronously inside the click gesture so browser popup blockers allow it.
    let authTab: Window | null = null;
    try {
      authTab = window.open("about:blank", "_blank");
      if (authTab) authTab.opener = null;
    } catch {
      authTab = null;
    }
    try {
      const res = await bridge.request<{ status: MonidAuthStatus; authorizationUrl?: string }>(
        "studio.monid.connect",
        { openBrowser: !authTab },
      );
      if (res?.status) setMonidAuth(res.status);
      const safeUrl =
        typeof res?.authorizationUrl === "string" && res.authorizationUrl.startsWith("https://")
          ? res.authorizationUrl
          : null;
      setMonidAuthorizeUrl(safeUrl);
      if (safeUrl && authTab && !authTab.closed) {
        authTab.location.href = safeUrl;
      } else if (authTab && !authTab.closed) {
        authTab.close();
      }
    } catch (e) {
      if (authTab && !authTab.closed) authTab.close();
      setMonidConnectingAction(false);
      setMonidAuthorizeUrl(null);
      setMonidAuth((prev) => ({
        connected: prev?.connected ?? false,
        connecting: false,
        reconnectRequired: prev?.reconnectRequired ?? false,
        expiresAt: prev?.expiresAt ?? null,
        workspaceLabel: prev?.workspaceLabel ?? null,
        signupUrl: prev?.signupUrl ?? "https://app.monid.ai/?aid=6SFIUG4I",
        lastError: e instanceof Error ? e.message : String(e),
      }));
    }
  }

  async function cancelConnectMonid() {
    setMonidConnectingAction(false);
    setMonidAuthorizeUrl(null);
    const bridge = getBridge();
    if (!bridge) return;
    try {
      const status = await bridge.request<MonidAuthStatus>("studio.monid.cancel", {});
      if (status) setMonidAuth(status);
    } catch {
      /* Ignore */
    }
  }

  async function disconnectMonid() {
    const bridge = getBridge();
    if (!bridge) return;
    setMonidDisconnecting(true);
    setMonidAuthorizeUrl(null);
    if (activeSearchIdRef.current) {
      const prevId = activeSearchIdRef.current;
      activeSearchIdRef.current = null;
      void bridge.request("studio.monid.searchCancel", { searchId: prevId }).catch(() => undefined);
    }
    try {
      const res = await bridge.request<{ status: MonidAuthStatus }>("studio.monid.disconnect", {});
      if (res?.status) setMonidAuth(res.status);
      setSearchState(INITIAL_SEARCH_STATE);
      setPreviewVideo(null);
      setAdaptVideo(null);
    } finally {
      setMonidDisconnecting(false);
    }
  }

  async function runViralSearch(broaden = false) {
    const bridge = getBridge();
    if (!bridge) {
      setSearchState((s) => ({
        ...s,
        error: "The studio helper isn't connected.",
        errorCode: "offline",
      }));
      return;
    }

    const minViews = parseCompactCount(searchState.minViewsText);
    const maxFollowers = parseCompactCount(searchState.maxFollowersText);
    if ((!broaden && searchState.manualFilters && (minViews.error || maxFollowers.error)) || !searchState.query.trim()) return;

    // Cancel any previous in-flight search so stale responses are ignored.
    if (activeSearchIdRef.current) {
      const prevId = activeSearchIdRef.current;
      void bridge.request("studio.monid.searchCancel", { searchId: prevId }).catch(() => undefined);
    }
    const searchId = crypto.randomUUID();
    activeSearchIdRef.current = searchId;
    setSearchState((s) => ({ ...s, searching: true, error: "", errorCode: "" }));

    try {
      const result = await bridge.request<ViralSearchResult>(
        broaden ? "studio.monid.search" : "studio.monid.discover",
        broaden ? { searchId, query: searchState.result?.query ?? searchState.query.trim(), sortBy: "relevance", postedWithin: "any", limit: 20 } : {
          searchId,
          slug,
          prompt: searchState.query.trim(),
          agent,
          model,
          effort,
          manualFilters: Boolean(searchState.manualFilters),
          filters: {
          sortBy: searchState.sortBy,
          postedWithin: searchState.postedWithin,
          minViews: minViews.value,
          maxFollowers: maxFollowers.value,
          limit: 20,
          },
        },
        360_000,
      );
      if (activeSearchIdRef.current !== searchId) return;
      activeSearchIdRef.current = null;
      setSearchState((s) => ({ ...s, ...(broaden ? { manualFilters: false, minViewsText: "", maxFollowersText: "", postedWithin: "any" as const, sortBy: "relevance" as const } : {}), searching: false, result, error: "", errorCode: "" }));
    } catch (e) {
      if (activeSearchIdRef.current !== searchId) return;
      void bridge.request("studio.monid.searchCancel", { searchId }).catch(() => undefined);
      activeSearchIdRef.current = null;
      const errCode = (e as { code?: string })?.code ?? "";
      if (errCode === "cancelled") {
        setSearchState((s) => ({ ...s, searching: false }));
        return;
      }
      if (errCode === "reconnect_required" || errCode === "not_connected") {
        void bridge
          .request<MonidAuthStatus>("studio.monid.status", {})
          .then((status) => setMonidAuth(status))
          .catch(() => undefined);
      }
      setSearchState((s) => ({
        ...s,
        searching: false,
        error: e instanceof Error ? e.message : String(e),
        errorCode: errCode,
      }));
    }
  }

  function cancelViralSearch() {
    const id = activeSearchIdRef.current;
    activeSearchIdRef.current = null;
    setSearchState((s) => ({ ...s, searching: false }));
    if (id) {
      void getBridge()?.request("studio.monid.searchCancel", { searchId: id }).catch(() => undefined);
    }
  }

  async function startMakeMyVersion(video: ViralVideoItem) {
    const bridge = getBridge();
    if (!bridge) {
      setSearchState((s) => ({ ...s, error: "The studio helper isn't connected.", errorCode: "offline" }));
      return;
    }
    activeAnalysisRef.current = null;
    setPreviewVideo(null);
    setAdaptVideo(video);
    setAdaptJob(null);
    setRecipe(null);
    setRecipePath(null);
    setAnalysisError("");
    setAnalyzing(false);

    try {
      const started = await bridge.request<ReferenceJob>("studio.reference.import", {
        slug,
        url: video.url,
        discovery: {
          provider: "monid",
          platform: "tiktok",
          videoId: video.embedId ?? video.id,
          creatorHandle: video.authorHandle,
          creatorDisplayName: video.authorDisplayName,
          caption: video.caption,
          views: video.views,
          likes: video.likes,
          comments: video.comments,
          shares: video.shares,
          currentFollowers: video.currentFollowers,
          durationSeconds: video.durationSeconds,
          postedAt: video.postedAt,
          query: searchState.result?.query ?? searchState.query,
          discoveredAt: searchState.result?.searchedAt ?? new Date().toISOString(),
        },
      });
      setAdaptJob(started);
      if (started.stage === "ready" && started.path) {
        setSelected(started.path);
        void triggerRecipeAnalysis(started.path);
      }
    } catch (e) {
      setAdaptJob({
        id: crypto.randomUUID(),
        slug,
        url: video.url,
        browser: null,
        stage: "failed",
        progress: null,
        error: {
          code: "failed",
          message: e instanceof Error ? e.message : String(e),
        },
      });
    }
  }

  async function retryAdaptImport(withBrowser?: string) {
    const bridge = getBridge();
    if (!bridge || !adaptVideo) return;
    setAnalysisError("");
    setRecipe(null);
    setRecipePath(null);
    try {
      const started = await bridge.request<ReferenceJob>(
        "studio.reference.import",
        adaptJob?.id && adaptJob.stage === "failed" && adaptJob.url
          ? { slug, id: adaptJob.id, ...(withBrowser ? { browser: withBrowser } : {}) }
          : { slug, url: adaptVideo.url, ...(withBrowser ? { browser: withBrowser } : {}) },
      );
      setAdaptJob(started);
    } catch (e) {
      setAdaptJob((prev) =>
        prev
          ? {
              ...prev,
              stage: "failed",
              error: { code: "failed", message: e instanceof Error ? e.message : String(e) },
            }
          : null,
      );
    }
  }

  function cancelAdaptImport() {
    if (!adaptJob) return;
    void getBridge()
      ?.request("studio.reference.cancel", { id: adaptJob.id })
      .catch(() => undefined);
  }

  async function confirmMakeMyVersion(options: {
    selection: AdaptationSelection;
    topic: string;
    notes: string;
  }) {
    if (!adaptJob?.path || !recipePath || !adaptVideo) return;
    setAdaptSubmitting(true);
    try {
      const prompt = buildMakeMyVersionPrompt({
        referencePath: adaptJob.path,
        recipePath,
        selection: options.selection,
        blank,
        topic: options.topic,
        notes: options.notes,
        attribution: {
          url: adaptVideo.url,
          creatorHandle: adaptVideo.authorHandle,
        },
      });
      onOpenChange(false);
      await onSend(prompt);
    } catch {
      setAnalysisError("Could not send your request. Please try again.");
      onOpenChange(true);
    } finally {
      setAdaptSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(event) => event.preventDefault()}
        className={
          isViralTab
            ? "flex h-[min(90vh,840px)] max-h-[90vh] w-[min(1040px,96vw)] max-w-[min(1040px,96vw)] flex-col gap-3 overflow-hidden p-4 transition-none sm:max-w-[min(1040px,96vw)] sm:p-6"
            : "flex max-h-[90vh] flex-col gap-3 overflow-hidden transition-none sm:max-w-md"
        }
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>Style Spy</DialogTitle>
            <DialogClose asChild>
              <Button type="button" size="sm" className="h-8 gap-1 px-3 text-xs font-medium shadow-sm">
                <X className="size-3.5" /><span>Close</span>
              </Button>
            </DialogClose>
          </div>
          <DialogDescription>
            {isViralTab
              ? "Discover public TikTok videos, preview them, and adapt their hook, structure, and editing style."
              : "Copy the look of a video you like: its cuts, captions, motion and transitions. Or clone a video you own as an editable project."}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as StyleSpyModeTab)}
          className={isViralTab ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden" : "min-h-0 gap-3"}
        >
          <TabsList className="w-full shrink-0 sm:w-fit">
            <TabsTrigger value="paste">
              <Link2 className="size-3.5" />
              Paste a link
            </TabsTrigger>
            <TabsTrigger value="viral">
              <Flame className="size-3.5" />
              What&apos;s viral
            </TabsTrigger>
          </TabsList>

          {activeTab === "paste" ? (
            <ScrollArea type="auto" className="-mx-6 -mb-6 flex min-h-0 flex-col" viewportClassName="min-h-0 overscroll-contain [&>div]:!block">
              <div className="flex flex-col gap-3 px-6 pt-1 pb-6">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newLink) void importUrl(url);
                  }}
                >
                  <Input
                    aria-label="Reference video URL"
                    placeholder="Paste an Instagram, TikTok, YouTube, or X link"
                    value={url}
                    disabled={disabled}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setHasRights(false);
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData("text");
                      if (!locked && referenceUrl(pasted)) void importUrl(pasted);
                    }}
                  />
                </form>
                <Label
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!locked) setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files[0];
                    if (file && !locked) void upload(file);
                  }}
                  className={`leading-normal select-auto gap-0 font-normal flex cursor-pointer items-center justify-center rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground hover:bg-muted/50 ${dragging ? "border-brand bg-brand/10 text-foreground" : ""} ${locked ? "pointer-events-none opacity-60" : ""}`}
                >
                  or drop a video here,&nbsp;
                  <span className="underline underline-offset-2">browse</span>
                  <Input
                    type="file"
                    className="sr-only size-px min-w-0 border-0 p-0 shadow-none"
                    accept="video/mp4,video/webm,video/quicktime,.m4v"
                    disabled={locked}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void upload(file);
                    }}
                  />
                </Label>
                {working && job && (
                  <div role="status" className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                      <span>{stageLabel(job)}</span>
                      <Button variant="link" size="xs"
                        type="button"
                        className="h-auto p-0 font-normal text-muted-foreground no-underline hover:text-foreground"
                        onClick={() =>
                          void getBridge()
                            ?.request("studio.reference.cancel", { id: job.id })
                            .catch(() => undefined)
                        }
                      >
                        Cancel
                      </Button>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className={
                          job.stage === "downloading"
                            ? "h-full bg-brand transition-[width]"
                            : "h-full w-1/3 animate-pulse bg-brand/60"
                        }
                        style={
                          job.stage === "downloading"
                            ? { width: `${Math.round((job.progress ?? 0) * 100)}%` }
                            : undefined
                        }
                      />
                    </div>
                  </div>
                )}
                {job?.stage === "failed" && job.error?.code !== "cancelled" && (
                  <div
                    role="alert"
                    className="flex flex-col gap-2 rounded-lg border border-destructive/40 p-3 text-sm"
                  >
                    <p className="text-destructive">{job.error?.message}</p>
                    {canRetryWithLogin ? (
                      <>
                        <p className="text-xs text-muted-foreground">
                          Sign in to the site in your browser and check you can watch
                          the video there, then retry. Agentcut uses that login once,
                          for this video only, and never saves it. Your computer may
                          ask to let it read the browser&apos;s saved logins: click Allow.
                        </p>
                        <div className="flex gap-2">
                          <ChoiceSelect
                            aria-label="Browser to use"
                            className="rounded-md border bg-background px-2 text-sm"
                            value={chosenBrowser}
                            onValueChange={(value) => setBrowser(value)}
                          >
                            {browserChoices.map((b) => (
                              <option key={b} value={b}>
                                {BROWSERS[b] ?? b}
                              </option>
                            ))}
                          </ChoiceSelect>
                          <Button
                            size="sm"
                            disabled={locked}
                            onClick={() => void retry(true)}
                          >
                            Retry with my browser login
                          </Button>
                        </div>
                      </>
                    ) : job.url &&
                      (job.error?.code === "network" ||
                        job.error?.code === "failed" ||
                        job.error?.code === "setup") ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="self-start"
                        disabled={locked}
                        onClick={() => void retry(false)}
                      >
                        Try again
                      </Button>
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                      Or drop the video file above.
                    </p>
                  </div>
                )}
                {preview && (
                  <video
                    key={preview.path}
                    src={studioFileUrl(slug, preview.path)}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label="Style reference preview"
                    className="max-h-56 w-full rounded-lg bg-black"
                    onError={() =>
                      setError(
                        "This video could not play in the browser. Try uploading an MP4 with H.264 video.",
                      )
                    }
                  />
                )}
                {references.length > 1 && (
                  <ChoiceSelect
                    aria-label="Saved references"
                    className="w-full rounded-md border bg-background p-1.5 text-xs"
                    value={preview?.path ?? ""}
                    onValueChange={(value) => {
                      setSelected(value);
                      setHasRights(false);
                      setNotice("");
                    }}
                  >
                    {references.map((a, i) => (
                      <option key={a.path} value={a.path}>
                        Reference {i + 1} · {new Date(a.updatedAt).toLocaleString()}
                      </option>
                    ))}
                  </ChoiceSelect>
                )}
                <div
                  role="group"
                  aria-label="What to make"
                  className="grid grid-cols-2 gap-1 rounded-lg border p-1 text-xs"
                >
                  {(
                    [
                      ["style", "Copy the style"],
                      ["clone", "Clone the video"],
                    ] as const
                  ).map(([value, label]) => (
                    <Button variant="ghost" size="xs"
                      key={value}
                      type="button"
                      aria-pressed={mode === value}
                      disabled={locked}
                      className={`h-auto font-normal rounded-md px-2 py-1.5 ${mode === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                      onClick={() => setMode(value)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                {clone && (
                  <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                    <p>
                      Your agent rebuilds this video as an editable project: text,
                      captions and graphics are redrawn, and footage and people stay
                      as clips of the original. It takes longer than copying the
                      style{blank ? "" : ", and it replaces the current edit (a backup is kept)"}.
                    </p>
                    <Label className="leading-normal select-auto font-normal flex items-start gap-2 text-foreground">
                      <Checkbox
                        className="mt-0.5"
                        checked={hasRights}
                        disabled={locked}
                        onCheckedChange={(checked) => setHasRights(checked === true)}
                      />
                      <span>I have the right to use this video.</span>
                    </Label>
                  </div>
                )}
                {blank && !clone && (
                  <div className="flex flex-col gap-1.5">
                    <SpeechTextarea
                      disabled={locked}
                      onDictatingChange={setDictatingTopic}
                      aria-label="What's your video about?"
                      placeholder="What's your video about? e.g. a 30-second launch video for my app, for indie founders"
                      rows={2}
                      className="min-h-0 resize-none text-sm"
                      value={topic}
                      onValueChange={setTopic}
                    />
                    <p className="text-xs text-muted-foreground">
                      Your project is empty, so your agent builds a new video in this
                      style and marks where your own footage goes.
                    </p>
                  </div>
                )}
                <SpeechTextarea
                  disabled={locked}
                  onDictatingChange={setDictatingNotes}
                  speechPriority="overlay"
                  aria-label="Anything to change"
                  placeholder="Anything to keep or change? (optional)"
                  rows={2}
                  className="min-h-0 resize-none text-sm"
                  value={notes}
                  onValueChange={setNotes}
                />
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                {notice && (
                  <p role="status" className="text-xs text-muted-foreground">
                    {notice}
                  </p>
                )}
                <Button
                  disabled={
                    disabled ||
                    busy ||
                    running ||
                    needsTopic ||
                    (clone && !hasRights) ||
                    dictatingTopic ||
                    dictatingNotes ||
                    (!newLink && !working && !preview)
                  }
                  onClick={copyStyle}
                >
                  {clone ? "Clone this video" : "Copy this style"}
                </Button>
              </div>
            </ScrollArea>
          ) : adaptVideo ? (
            <MakeMyVersionPanel
              video={adaptVideo}
              job={adaptJob}
              analyzing={analyzing}
              analysisError={analysisError}
              recipe={recipe}
              recipePath={recipePath}
              browsers={browsers}
              blank={blank}
              disabled={disabled}
              running={running}
              submitting={adaptSubmitting}
              onBack={() => {
                activeAnalysisRef.current = null;
                setAdaptVideo(null);
              }}
              onCancelImport={cancelAdaptImport}
              onRetryImport={(b) => void retryAdaptImport(b)}
              onRetryAnalyze={() => {
                if (adaptJob?.path) void triggerRecipeAnalysis(adaptJob.path, true);
              }}
              onConfirm={confirmMakeMyVersion}
            />
          ) : previewVideo ? (
            <ViralPreview
              key={previewVideo.id}
              video={previewVideo}
              disabled={disabled}
              running={running}
              onBack={() => setPreviewVideo(null)}
              onMakeMyVersion={(v) => void startMakeMyVersion(v)}
            />
          ) : (
            <ViralDiscovery
              auth={monidAuth}
              authLoading={monidAuth === null && !disabled}
              connectingAction={monidConnectingAction}
              authorizeUrl={monidAuthorizeUrl}
              disconnecting={monidDisconnecting}
              searchState={searchState}
              disabled={disabled}
              running={running}
              onSearchStateChange={(patch) => setSearchState((s) => ({ ...s, ...patch }))}
              onConnect={() => void connectMonid()}
              onCancelConnect={() => void cancelConnectMonid()}
              onDisconnect={() => void disconnectMonid()}
              onSearch={() => void runViralSearch()}
              onBroadenSearch={() => void runViralSearch(true)}
              onCancelSearch={cancelViralSearch}
              onSelectPreview={(v) => setPreviewVideo(v)}
              onMakeMyVersion={(v) => void startMakeMyVersion(v)}
            />
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
