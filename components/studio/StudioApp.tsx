"use client";
import dynamic from "next/dynamic";
import { ProjectPicker } from "./ProjectPicker";
const ClipCanvas = dynamic(() => import("./ClipCanvas"), { ssr: false });
import { dateLabel, localDateKey } from "@/lib/studio/project-folders";
import { ReleaseVideoStatus } from "./ReleaseVideoStatus";
import { usePlaying } from "@/components/studio/usePlaying";
import { useScrubber } from "@/components/studio/useScrubber";
import { usePreviewProxies } from "@/lib/studio/use-preview-proxies";
import { ConfirmHost, confirmDestructive, isConfirmOpen } from "@/components/studio/ConfirmHost";

import { StyleActionRail } from "@/components/studio/styles/StyleActionRail";
import { TooltipHint } from "@/components/ui/tooltip";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";
import { MusicSidebar, type MusicChoice, type MusicSidebarHandle } from "@/components/studio/MusicPicker";
import {
  ChevronDown,
  Film,
  Settings2,
  Captions,
  History,
  Palette,
  Download,
  FilePlus2,
  Loader2,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Share2,
  Smartphone,
  Trash2,
  Undo2,
  Monitor,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { ToolMenuItem, ToolMenuLabel } from "./ToolMenuItem";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import ThemeToggle from "@/components/ThemeToggle";
import { ChatPanel } from "@/components/studio/ChatPanel";
import { StylesGallery } from "@/components/studio/styles/StylesGallery";
import { SaveEditingStyle } from "@/components/studio/styles/SaveEditingStyle";
import { StyleSpy, StyleSpyTab } from "@/components/studio/StyleSpy";
import { Cinematic, CinematicTab } from "@/components/studio/Cinematic";
import { Recorder } from "@/components/studio/Recorder";
import { VideoFormatPicker } from "@/components/studio/VideoFormatPicker";
import { CreativeIdeas, CreativeStart } from "@/components/studio/CreativeStart";
import { SimpleVideoInput } from "@/components/studio/SimpleVideoInput";
import {
  APP_VERSION,
  CHANGELOG_URL,
  CINEMATIC_HELPER_VERSION,
  isOlderVersion,
  MIN_HELPER_VERSION,
} from "@/lib/version";
import { IN_DESKTOP_APP, UPDATE_HELPER } from "@/lib/studio/commands";
import { hasProjectLaunchMedia } from "@/lib/studio/product-launch";
import type { NewVideoRequest } from "@/lib/studio/video-requests";
import { StylesTab } from "@/components/studio/styles/StylesTab";
import { getMotionStyle, type MotionStyle } from "@/motion/components";
import {
  StudioAgentContext,
  useAgentName,
} from "@/components/studio/StudioAgent";
import { ConnectScreen } from "@/components/studio/ConnectScreen";
import { ExportDialog } from "@/components/studio/ExportDialog";
import { IncomingShareDialog, ShareDialog } from "@/components/studio/ShareDialogs";
import { McpDialog, McpTools, RolinoButton, RolinoContext } from "./McpDialog";
import { rendersFrom } from "./RendersList";
import { PhoneDialog } from "@/components/studio/PhoneDialog";
import { SHARE_AVAILABLE, shareFromHash } from "@/lib/studio/share";
import { communityFileUrl, communityStyleFromHash } from "@/lib/community-styles";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { VoicesDialog } from "@/components/studio/VoicesDialog";
import { TranscriptionDialog } from "@/components/studio/TranscriptionDialog";
import { StudioInspector, RendersPanel } from "@/components/studio/StudioInspector";
import { StudioPreview } from "@/components/studio/StudioPreview";
import { StudioTimeline } from "@/components/studio/StudioTimeline";
import { useStudioController } from "@/components/studio/useStudioController";
import { captureFrame } from "@/lib/studio/capture";
import { variantSize } from "@/lib/studio/composition-props";
import {
  burnStrokes,
  describeStrokes,
  type DrawStroke,
} from "@/lib/studio/drawing";
import {
  addClip,
  clipEnd,
  deleteClips,
  duplicateClip,
  findClip,
  splitClip,
  uniqueClipId,
} from "@/lib/studio/edit";
import { studioFileUrl } from "@/lib/studio/bundle";
import { forgetStills, setStillsPaused } from "@/lib/studio/scene-stills";
import type { StudioClip } from "@/lib/studio/types";
import { uploadToProject } from "@/lib/studio/export";
import { renderGroups } from "@/lib/studio/editing-styles";
import type {
  AssetEntry,
  ChatReference,
  ProjectSummary,
  StudioLayers,
} from "@/lib/studio/types";
import { referenceFromAsset, uploadChatFiles, uploadFailureMessage } from "@/components/studio/ChatReferences";
import { formatFrameTime } from "@/lib/studio/format";
import { TimelineThumbs } from "@/components/studio/timeline-thumbs";
import {
  agentChoiceStore,
  canPickAgent,
  effortChoiceStore,
  effortsFor,
  modelChoiceStore,
  pickAgent,
  pickEffort,
  pickModel,
  studioAgents,
} from "@/lib/studio/agents";
import { ownsKey } from "@/lib/studio/keyboard";

const TIMELINE_HEIGHT_KEY = "agentcut.timelineHeight";

function readNumber(key: string, fallback: number) {
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

/** Rounded card for each area (chat, preview, panel, timeline) on the tinted page. */
const PANEL =
  "min-h-0 overflow-hidden rounded-2xl border border-border bg-background shadow-sm";

export function StudioApp() {
  const studio = useStudioController();
  const { toolContext } = studio;
  const colorTools = useMemo(
    () => ({
      getModule: () => toolContext.current?.getModule() ?? null,
      run: async (method: string, params: Record<string, unknown>) => {
        if (!toolContext.current) throw new Error("The studio page is still loading.");
        const { runStudioTool } = await import("@/lib/studio/agent-tools");
        return runStudioTool(method, params, toolContext.current);
      },
    }),
    [toolContext],
  );
  const {
    status,
    info,
    doc,
    loaded,
    frameStore,
    playerRef,
    selection,
    setSelection,
    variant,
    chat,
  } = studio;
  const agentChoice = useSyncExternalStore(
    agentChoiceStore.subscribe,
    agentChoiceStore.get,
    agentChoiceStore.getServer,
  );
  const pickerProjects = useMemo(() => studio.projects.map(project => project.canvasVersion
    ? { ...project, name: project.name + " · " + project.canvasVersion }
    : project), [studio.projects]);
  const activeCutName = pickerProjects.find(project => project.slug === doc?.slug)?.name ?? doc?.project?.name;
  const agents = studioAgents(info);
  const agent = pickAgent(agents, agentChoice, info?.defaultAgent);
  const workingAgentId = chat.messages.find(message => message.id === chat.running)?.agent;
  const workingAgentName = agents.find(item => item.id === workingAgentId)?.name ?? agent?.name ?? "Agent";
  const agentPickable = canPickAgent(info);
  const modelChoices = useSyncExternalStore(
    modelChoiceStore.subscribe,
    modelChoiceStore.get,
    modelChoiceStore.getServer,
  );
  const model = agentPickable ? pickModel(agent, modelChoices) : null;
  const effortChoices = useSyncExternalStore(
    effortChoiceStore.subscribe,
    effortChoiceStore.get,
    effortChoiceStore.getServer,
  );
  const efforts = agentPickable ? effortsFor(agent, model) : [];
  const effort = agentPickable ? pickEffort(agent, model, effortChoices) : null;
  const [playing, setPlaying] = usePlaying(doc?.slug ?? null);
  const [drawingOpen, setDrawingOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(() => new URLSearchParams(window.location.search).get("view") === "canvas");
  const [simple, setSimple] = useState(!canvasOpen);
  const canvasBridge = status === "connected" ? studio.getBridge() : null;
  const { getDoc } = studio;
  const autoCanvas = useRef<string | null>(null);

  useEffect(() => {
    if (!canvasBridge) return;
    const off = canvasBridge.on("studio.canvas.created", event => {
      const { project } = event as { project: string };
      if (project !== getDoc()?.slug || autoCanvas.current === project) return;
      autoCanvas.current = project;
      playerRef.current?.pause();
      setSimple(false);
      setCanvasOpen(true);
    });
    return () => { off(); };
  }, [canvasBridge, getDoc, playerRef]);
  const canvasAvailable = Boolean(doc && info?.features?.includes("clip-canvas"));
  const showCanvas = canvasOpen && canvasAvailable && !simple;
  const [previewOrigin, setPreviewOrigin] = useState<DOMRect>();
  const [playRequested, setPlayRequested] = useState<string | null>(null);
  useEffect(() => {
    if (!playRequested) return;
    if (!showCanvas && playRequested === doc?.slug && !chat.running) {
      if (!studio.moduleError && (!playerRef.current || loaded?.slug !== playRequested)) return;
      if (!studio.moduleError) playerRef.current?.play();
    }
    setPlayRequested(null);
  }, [playRequested, showCanvas, doc?.slug, loaded, playerRef, chat.running, studio.moduleError]);

  const [stylesBySlug, setStylesBySlug] = useState<Record<string, MotionStyle | null>>({});
  const selectedStyle = stylesBySlug[doc?.slug ?? ""] ?? null;
  const selectStyle = (style: MotionStyle | null) => setStylesBySlug((all) => ({ ...all, [doc?.slug ?? ""]: style }));
  const musicSidebar = useRef<MusicSidebarHandle>(null);
  const [uploadCounts, setUploadCounts] = useState<Record<string, number>>({});
  const [musicBySlug, setMusicBySlug] = useState<Record<string, MusicChoice | null>>({});
  const selectedMusic = musicBySlug[doc?.slug ?? ""] ?? null;
  const selectMusic = (music: MusicChoice | null) => setMusicBySlug((all) => ({ ...all, [doc?.slug ?? ""]: music }));
  const [chatOpen, setChatOpen] = useState(true);
  // Files attached to the next chat message, per project.
  const [referencesBySlug, setReferencesBySlug] = useState<
    Record<string, ChatReference[]>
  >({});
  const chatSlug = doc?.slug ?? "";
  const chatReferences = referencesBySlug[chatSlug] ?? [];
  const setChatReferences = useCallback(
    (
      update:
        | ChatReference[]
        | ((current: ChatReference[]) => ChatReference[]),
    ) =>
      setReferencesBySlug((all) => ({
        ...all,
        [chatSlug]:
          typeof update === "function" ? update(all[chatSlug] ?? []) : update,
      })),
    [chatSlug],
  );
  const [voicesOpen, setVoicesOpen] = useState(false);
  const composer = useRef<{ append(prompt: string): void }>(null);
  const [mcpDialog, setMcpDialog] = useState<{ chat: string; slug: string; path?: string } | "settings" | null>(null);
  if (mcpDialog && mcpDialog !== "settings" && mcpDialog.chat !== chatSlug) setMcpDialog(null);
  const [rendersOpen, setRendersOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [transcriptionOpen, setTranscriptionOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [pendingAsks, setPendingAsks] = useState<
    { frame: number; text: string }[]
  >([]);
  // Pins clear when the agent has finished everything, queued messages included.
  const chatIdle =
    !chat.running && !chat.messages.some((m) => m.status === "queued");
  const [wasIdle, setWasIdle] = useState(chatIdle);
  if (chatIdle !== wasIdle) {
    setWasIdle(chatIdle);
    if (chatIdle && pendingAsks.length) setPendingAsks([]);
  }
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const postRender = useCallback((slug: string, path: string) => {
    setRendersOpen(false);
    setExportOpen(false);
    setMcpDialog({ chat: chatSlug, slug, path });
  }, [chatSlug]);
  const [saveStyleOpen, setSaveStyleOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // Opened from a share link (/s/<id>#<key> forwards to /studio#share=<id>.<key>).
  const [incomingShare, setIncomingShare] = useState(() => shareFromHash(window.location.hash));
  const [incomingHidden, setIncomingHidden] = useState(false);
  // Before the helper reports its version and features, don't claim it's too old.
  const shareSupported = info ? Boolean(info.features?.includes("share")) : true;
  const [stylesOpen, setStylesOpen] = useState(false);
  // Opened from a community style's "Open in Agentcut" (/studio#community-style=<id>).
  const [communityFocus, setCommunityFocus] = useState(() => communityStyleFromHash(window.location.hash));
  const communitySupported = status === "connected" && Boolean(info?.features?.includes("community-styles"));
  const communityHint =
    status !== "connected"
      ? "Connect the helper to add styles and make demos."
      : info && !info.features?.includes("community-styles")
        ? `Community styles need a newer helper (you have ${info.version ?? "an older one"}). ${UPDATE_HELPER}`
        : null;
  useEffect(() => {
    const onHash = () => {
      const id = communityStyleFromHash(window.location.hash);
      if (id) setCommunityFocus(id);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // The Styles dialog belongs to an open project; open it once there is one.
  const hasProject = Boolean(doc?.project);
  const [openedForCommunity, setOpenedForCommunity] = useState<string | null>(null);
  if (communityFocus && hasProject && openedForCommunity !== communityFocus) {
    setOpenedForCommunity(communityFocus);
    setStylesOpen(true);
  }
  if (!communityFocus && openedForCommunity) setOpenedForCommunity(null);
  const communityFocusHandled = useCallback(() => {
    setCommunityFocus(null);
    if (communityStyleFromHash(window.location.hash))
      history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);
  // Every project's renders, for a saved style's demo clip (any project, the open one first).
  const projectList = studio.projects;
  const openSlug = doc?.slug ?? null;
  const getStudioBridge = studio.getBridge;
  const loadRenderGroups = useCallback(async () => {
    const bridge = getStudioBridge();
    if (!bridge) throw new Error("Connect the helper to find your renders.");
    const listed = await Promise.all(
      projectList.map(async (project) => {
        try {
          const { assets } = await bridge.request<{ assets: AssetEntry[] }>("studio.assets.list", { slug: project.slug });
          return { slug: project.slug, name: project.name, assets };
        } catch {
          return { slug: project.slug, name: project.name, assets: [] };
        }
      }),
    );
    return renderGroups(listed, openSlug);
  }, [getStudioBridge, projectList, openSlug]);
  const [stagingStyle, setStagingStyle] = useState(false);
  const [styleSpyOpen, setStyleSpyOpen] = useState(false);
  const [cinematicOpen, setCinematicOpen] = useState(false);
  // An export in progress (browser or this computer) stays visible on the Export button and the
  // tab title after the dialog closes, like the editor's export.
  const exportJob = studio.exportJob;
  const exporting =
    exportJob && !["done", "error", "cancelled"].includes(exportJob.stage)
      ? exportJob
      : null;
  const exportPercent = exporting
    ? Math.round(Math.max(0, Math.min(1, exporting.progress)) * 100)
    : 0;
  useTabTitleProgress(
    exporting
      ? exporting.stage === "installing"
        ? "Installing Remotion"
        : `${exportPercent}% Exporting`
      : null,
  );
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectDate, setNewProjectDate] = useState<string | undefined>();
  const [projectToDelete, setProjectToDelete] = useState<ProjectSummary | null>(
    null,
  );
  // The studio renders client-only (see app/studio/page.tsx), so localStorage is available here.
  const [timelineHeight, setTimelineHeight] = useState(() =>
    readNumber(TIMELINE_HEIGHT_KEY, 300),
  );
  const timelinePanel = useRef<HTMLDivElement>(null);
  const resizeRef = useRef<{ pointer: number; startY: number; startHeight: number; height: number } | null>(null);
  function finishResize(pointer: number) {
    const drag = resizeRef.current;
    if (!drag || drag.pointer !== pointer) return;
    resizeRef.current = null;
    setTimelineHeight(drag.height);
    try { localStorage.setItem(TIMELINE_HEIGHT_KEY, String(Math.round(drag.height))); } catch {}
  }

  const layers = doc?.layers ?? null;
  const readOnly = !doc?.layers || status !== "connected";

  const { scrubber, pictures: scrubPictures } = useScrubber({
    playerRef,
    frameStore,
    previewPerf: studio.previewPerf,
    doc,
    loaded,
    variant,
    playing,
    busy: Boolean(exporting || chat.running),
  });
  const proxies = usePreviewProxies(doc?.slug ?? null, doc?.layers ?? null, playing, studio.assets);
  // Drawing timeline and card pictures blocks the page: hold them while the preview plays.
  useEffect(() => {
    setStillsPaused(playing);
    return () => setStillsPaused(false);
  }, [playing]);
  // Stills are kept across project switches. A replaced file has the same path, so its project's go.
  useEffect(() => {
    const off = canvasBridge?.on("studio.assets", (event) => forgetStills((event as { slug: string }).slug));
    return () => void off?.();
  }, [canvasBridge]);
  const seek = useCallback(
    (frame: number) => {
      if (scrubber.active) {
        scrubber.to(frame);
        return;
      }
      playerRef.current?.seekTo(frame);
      frameStore.set(frame);
    },
    [frameStore, playerRef, scrubber],
  );

  const split = useCallback(() => {
    if (readOnly || !layers || selection.length === 0) return;
    let next: StudioLayers = layers;
    const frame = frameStore.get();
    const created: string[] = [];
    for (const id of selection) {
      const location = findClip(next, id);
      if (!location || location.track.locked) continue;
      const result = splitClip(next, id, frame);
      next = result.layers;
      if (result.newId) created.push(result.newId);
    }
    if (next !== layers) {
      studio.commitLayers(next, layers);
      if (created.length) setSelection(created);
    } else {
      toast.message("Put the playhead inside the selected clip to split it.");
    }
  }, [frameStore, layers, readOnly, selection, setSelection, studio]);

  const remove = useCallback(async () => {
    if (readOnly || !layers || selection.length === 0 || isConfirmOpen()) return;
    const ids = selection.filter((id) => !findClip(layers, id)?.track.locked);
    if (ids.length === 0) return;
    const only = ids.length === 1 ? findClip(layers, ids[0])?.clip : null;
    const confirmed = await confirmDestructive({
      title: only ? `Delete “${only.name ?? only.id}”?` : `Delete ${ids.length} clips?`,
      description: `You can bring ${only ? "it" : "them"} back with Undo.`,
      action: only ? "Delete clip" : "Delete clips",
    });
    if (!confirmed) return;
    // The agent may have edited the timeline while the dialog was open: delete from what's there now.
    const current = studio.toolContext.current?.getDoc()?.layers ?? layers;
    studio.commitLayers(deleteClips(current, ids), current);
    setSelection([]);
  }, [layers, readOnly, selection, setSelection, studio]);

  const duplicate = useCallback(() => {
    if (readOnly || !layers || selection.length !== 1) return;
    if (findClip(layers, selection[0])?.track.locked) return;
    const result = duplicateClip(layers, selection[0]);
    if (!result.newId) return;
    studio.commitLayers(result.layers, layers);
    setSelection([result.newId]);
  }, [layers, readOnly, selection, setSelection, studio]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The confirmation has the keyboard while it is open.
      if (isConfirmOpen()) return;
      if (
        ownsKey(event) ||
        mcpDialog ||
        exportOpen ||
        saveStyleOpen ||
        newProjectOpen ||
        voicesOpen ||
        cinematicOpen ||
        stylesOpen ||
        styleSpyOpen ||
        readOnly
      )
        return;
      const mod = event.metaKey || event.ctrlKey;
      const duration = doc?.project?.durationInFrames ?? 1;
      if (event.key === " ") {
        event.preventDefault();
        if (!chat.running) playerRef.current?.toggle();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const step =
          (event.shiftKey ? 10 : 1) * (event.key === "ArrowLeft" ? -1 : 1);
        seek(Math.max(0, Math.min(duration - 1, frameStore.get() + step)));
      } else if (event.key === "Home") {
        seek(0);
      } else if (event.key === "End") {
        seek(duration - 1);
      } else if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) studio.redo();
        else studio.undo();
      } else if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        studio.redo();
      } else if (mod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicate();
      } else if (!mod && event.key.toLowerCase() === "s") {
        split();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        void remove();
      } else if (event.key === "Escape") {
        setSelection([]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    chat.running,
    cinematicOpen,
    doc?.project?.durationInFrames,
    duplicate,
    exportOpen,
    mcpDialog,
    saveStyleOpen,
    frameStore,
    newProjectOpen,
    voicesOpen,
    stylesOpen,
    styleSpyOpen,
    readOnly,
    playerRef,
    remove,
    seek,
    setSelection,
    split,
    studio,
  ]);

  // A file dropped outside a drop zone (or on a disabled one) would make the browser open it and
  // leave the studio. Drop zones handle their events first; this only cancels what they didn't.
  useEffect(() => {
    const guard = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files"))
        return;
      event.preventDefault();
      if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, []);

  const sendChat = useCallback(
    async (
      text: string,
      options: { attachFrame: boolean; references?: ChatReference[]; newVideo?: NewVideoRequest },
    ) => {
      if (options.newVideo && !info?.features?.includes("chat-video-creation")) {
        const message = "The running helper cannot create a separate video from chat yet. Update the helper before starting this video. Your current edit is safe.";
        toast.error(message);
        throw new Error(message);
      }
      if (options.newVideo?.type === "feature-launch" && !info?.features?.includes("feature-launch")) {
        const message = "Update the helper to create a Feature Launch video. Your current edit is safe.";
        toast.error(message);
        throw new Error(message);
      }
      const attachments: string[] = [];
      if (options.attachFrame && doc && loaded) {
        try {
          const frame = frameStore.get();
          const blob = await captureFrame({
            doc,
            loaded,
            variant,
            frame,
            scale: 0.5,
          });
          attachments.push(
            await uploadToProject(
              doc.slug,
              `.studio/attachments/frame-${frame}-${Date.now()}.png`,
              blob,
            ),
          );
        } catch (error) {
          toast.error(
            `Couldn't attach the frame: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      await studio.sendChat(text, {
        attachments,
        references: options.references ?? [],
        agent: agentPickable ? agent?.id : undefined,
        model: model ?? undefined,
        effort: effort ?? undefined,
        newVideo: options.newVideo,
        sourceSlug: options.newVideo ? doc?.slug : undefined,
      });
    },
    [agent?.id, agentPickable, model, effort, doc, frameStore, loaded, studio, variant, info],
  );

  /** A camera take goes at the end of the Footage track (made when missing). */
  const addTake = async (
    path: string,
    take: { seconds: number; startSeconds: number },
  ) => {
    if (!doc?.layers || !doc.project) return;
    const { fps } = doc.project;
    // The file starts with the countdown (encoder warm-up): the clip skips it.
    const trimStart = Math.round(take.startSeconds * fps);
    let total = Math.round(take.seconds * fps);
    try {
      const { mediaInfo } = await import("@/lib/studio/audio/media-info");
      const info = (await mediaInfo(studioFileUrl(doc.slug, path), path, fps)) as {
        frames?: number;
      };
      if (info.frames && Number.isFinite(info.frames)) total = info.frames;
    } catch {}
    // Metadata can finish after a project switch or another timeline edit.
    if (studio.getDoc()?.slug !== doc.slug || studio.getDoc()?.layers !== doc.layers) {
      throw new Error("File saved. The project changed during upload. Add the file from Assets when ready.");
    }
    if (!Number.isFinite(total) || total <= trimStart) {
      throw new Error("File saved, but its video duration could not be read.");
    }
    const duration = Math.max(1, total - trimStart);
    const footage =
      doc.layers.tracks.find(
        (track) => track.kind === "video" && /footage/i.test(track.name ?? ""),
      ) ?? doc.layers.tracks.find((track) => track.kind === "video");
    const from = footage
      ? Math.max(0, ...(footage.clips as StudioClip[]).map(clipEnd))
      : 0;
    const id = uniqueClipId(doc.layers, "take");
    const clip = {
      id,
      name: path.split("/").pop(),
      from,
      duration,
      src: path,
      trimStart,
      fit: "cover",
    } as StudioClip;
    const result = addClip(doc.layers, "video", clip, {
      trackId: footage?.id,
      trackName: "Footage",
    });
    studio.commitLayers(
      result.layers,
      doc.layers,
      Math.max(doc.project.durationInFrames, from + duration),
    );
    setSelection([id]);
    // Nothing runs yet: the take waits on the chat composer for the user to say what they want.
    setChatOpen(true);
    setChatReferences((current) =>
      current.some((r) => r.path === path)
        ? current
        : [...current, { path, kind: "video" }],
    );
    toast.success("Take added. Tell the agent what you'd like to do with it.");
  };

  // What the timeline's film strips draw with: the compiled project and the variant on screen.
  const project = doc?.project;
  const slug = doc?.slug;
  const thumbSource = useMemo(
    () => (project && slug ? { loaded, project, variant, slug, proxies: proxies.ready, proxiesChecked: proxies.checked } : null),
    [loaded, project, variant, slug, proxies.ready, proxies.checked],
  );

  const askAt = async (frame: number, text: string) => {
    seek(frame);
    await sendChat(text, { attachFrame: true });
  };

  /** The pencil: the frame goes with the drawing burned in, and the strokes as coordinates. */
  const drawingSupported = Boolean(info?.features?.includes("drawing"));
  const askWithDrawing = async (strokes: DrawStroke[], text: string) => {
    if (!doc?.project || !loaded) return;
    const frame = frameStore.get();
    const fps = doc.project.fps;
    const size = variantSize(doc.project, variant);
    const description = describeStrokes(strokes, size);
    const attachments: string[] = [];
    try {
      const still = await captureFrame({ doc, loaded, variant, frame, scale: 0.5 });
      attachments.push(
        await uploadToProject(
          doc.slug,
          `.studio/attachments/drawing-${frame}-${Date.now()}.png`,
          await burnStrokes(still, strokes, size.width),
        ),
      );
    } catch (error) {
      toast.error(
        `Couldn't attach the frame: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const message = `[Drawing at ${formatFrameTime(frame, fps)} · frame ${frame}] ${text}`;
    // Older helpers drop unknown context: the strokes ride in the message instead.
    await studio.sendChat(
      drawingSupported ? message : `${message}\n\n${description}`,
      {
        attachments,
        agent: agentPickable ? agent?.id : undefined,
        model: model ?? undefined,
        effort: effort ?? undefined,
        drawing: drawingSupported ? description : undefined,
      },
    );
    setPendingAsks((list) => [...list, { frame, text }]);
  };

  const stylesSupported = Boolean(info?.features?.includes("styles"));
  const currentStyle = getMotionStyle(doc?.project?.style);
  const useStyle = (styleId: string) => {
    if (doc?.project)
      void studio.saveProject({ ...doc.project, style: styleId });
  };
  const restyle = async (style: MotionStyle) => {
    if (!doc?.project) return;
    await studio.saveProject({ ...doc.project, style: style.id });
    setChatOpen(true);
    await sendChat(
      `Use the ${style.name} style for this video: restyle the edit (graphics, positions, captions, camera) following STYLES.md.`,
      { attachFrame: false },
    );
  };

  // Keep this as the provider's second child in both connection states so an import stays mounted.
  const incomingShareUi = incomingShare ? (
    <>
      <IncomingShareDialog
        share={incomingShare}
        connected={status === "connected"}
        helperVersion={info?.version ?? null}
        supported={shareSupported}
        getBridge={studio.getBridge}
        open={!incomingHidden}
        onHide={() => setIncomingHidden(true)}
        onOpen={studio.openProject}
        onClose={() => {
          setIncomingShare(null);
          // Drop the key from the address bar so a reload doesn't offer it again.
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }}
      />
      {incomingHidden ? (
        <Button
          type="button"
          onClick={() => setIncomingHidden(false)}
          className="fixed right-4 bottom-4 z-50 gap-1.5 shadow-lg"
        >
          <Share2 /> A shared project is waiting
        </Button>
      ) : null}
    </>
  ) : null;

  if (status !== "connected" && !info) {
    return (
      <StudioAgentContext.Provider value={agent}>
        <ConnectScreen status={status} onReconnect={studio.reconnect} />
        {incomingShareUi}
      </StudioAgentContext.Provider>
    );
  }

  const variants = Object.entries(doc?.project?.variants ?? {});
  const blankVideo = Boolean(doc?.layers && !doc.layers.tracks.some((track) => track.clips.length));

  return (
    <StudioAgentContext.Provider value={agent}>
      <RolinoContext.Provider value={postRender}>
      {mcpDialog && <McpDialog
        key={agent?.id}
        getBridge={studio.getBridge}
        supported={Boolean(info?.features?.includes("mcp-access"))}
        project={mcpDialog === "settings" ? undefined : mcpDialog.slug}
        paths={mcpDialog === "settings" ? [] : mcpDialog.path ? [mcpDialog.path] : rendersFrom(studio.assets).map(item => item.path)}
        canRender={Boolean(loaded && doc?.project)}
        rendering={Boolean(exporting)}
        onClose={() => setMcpDialog(null)}
        onRender={() => { setMcpDialog(null); setExportOpen(true); }}
        onDraft={path => {
          if (mcpDialog === "settings") return;
          setMcpDialog(null);
          setChatOpen(true);
          const file = JSON.stringify(`projects/${mcpDialog.slug}/${path}`);
          composer.current?.append(`Use Rolino to prepare a social post for the rendered video ${file}. Write a caption that fits the video and the platform. Ask me for any missing details about the account, platform, date, time and time zone. Use Rolino’s approval process before scheduling or publishing.`);
        }}
      />}
      <div className={cn("studio-app flex h-dvh min-h-0 flex-col overflow-hidden bg-muted text-foreground", simple && "studio-simple")}>
        <header className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2">
          <Link
            href={IN_DESKTOP_APP ? "/studio" : "/"}
            aria-label="Agentcut home"
            className="mr-1 px-1 font-display text-lg font-extrabold tracking-[-0.04em]"
          >
            agent<span className="text-brand">cut</span>
          </Link>
          <TooltipHint content={`Editor ${APP_VERSION}${info?.version ? ` · helper ${info.version}` : ""}. See what's new.`}>
            <a
              href={CHANGELOG_URL}
              target="_blank"
              rel="noreferrer"
              className="-ml-1 mr-1 text-[10px] font-semibold text-muted-foreground tabular-nums hover:text-foreground"
            >
              v{APP_VERSION}
            </a>
          </TooltipHint>
          <ProjectPicker
            projects={pickerProjects}
            currentSlug={doc?.slug}
            name={activeCutName}
            opening={studio.opening}
            connected={status === "connected"}
            canMove={info?.features?.includes("project-folders") ?? false}
            onOpen={slug => void studio.openProject(slug)}
            onCreate={date => { setNewProjectDate(date); setNewProjectOpen(true); }}
            onDelete={setProjectToDelete}
            onMove={async (slug, date) => {
              const bridge = studio.getBridge();
              if (!bridge) throw new Error("Connect the helper to move a project.");
              await bridge.request("studio.projects.move", { slug, date });
            }}
          />

          {variants.length > 1 ? (
            <div className="studio-variants ml-2 flex items-center rounded-full bg-background p-0.5 shadow-sm">
              {variants.map(([name, size]) => {
                const Icon = size.height > size.width ? Smartphone : Monitor;
                return (
                  <TooltipHint content={`${name} ${size.width}×${size.height}`} key={name}>
                    <Button variant="ghost" size="xs"
                      type="button"
                      aria-pressed={variant === name}
                      onClick={() => {
                        studio.setVariant(name);
                        if (showCanvas && doc?.project && doc.project.defaultVariant !== name) {
                          void studio.saveProject({ ...doc.project, defaultVariant: name });
                        }
                      }}
                      className={cn(
                        "flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground",
                        variant === name && "bg-muted text-foreground",
                      )}
                    >
                      <Icon className="size-3.5" /> {name}
                    </Button>
                  </TooltipHint>
                );
              })}
            </div>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" aria-label="Choose editor view">
                  {simple ? "Simple" : showCanvas ? "Canvas" : "Advanced"} <ChevronDown className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={simple ? "simple" : showCanvas ? "canvas" : "advanced"} onValueChange={(view) => {
                  playerRef.current?.pause();
                  setSimple(view === "simple");
                  setCanvasOpen(view === "canvas");
                }}>
                  <DropdownMenuRadioItem value="simple">Simple view</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="advanced">Advanced editor</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="canvas" disabled={!canvasAvailable}>Canvas</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Sheet open={toolsOpen} onOpenChange={setToolsOpen}>
              <SheetTrigger asChild>
                <Button type="button" variant="ghost" size="sm"><Settings2 /> Tools</Button>
              </SheetTrigger>
              <SheetContent side="right" className="h-dvh w-full gap-5 p-5 sm:max-w-sm">
                <SheetHeader className="gap-2 px-3 pb-1 pt-2 pr-8">
                  <SheetTitle className="text-lg leading-none">Studio tools</SheetTitle>
                  <SheetDescription>Creation, sharing, and workspace settings.</SheetDescription>
                </SheetHeader>
                <ScrollArea className="flex min-h-0 flex-col flex-1" viewportClassName="min-h-0 overscroll-contain [&>div]:!block">
                  <div className="flex flex-col gap-1">
                    <ToolMenuItem icon={Video} label="Record video" description="Record a clip with your camera." disabled={readOnly || !doc?.project} onClick={() => { setToolsOpen(false); setRecordOpen(true); }} />
                    <ToolMenuItem icon={Mic} label="Voice-over & music" description="Set up voices and music generation." disabled={status !== "connected"} onClick={() => { setToolsOpen(false); setVoicesOpen(true); }} />
                    <ToolMenuItem icon={Captions} label="Transcription" description="Set up speech-to-text for your videos." disabled={status !== "connected"} onClick={() => { setToolsOpen(false); setTranscriptionOpen(true); }} />
                    <McpTools disabled={status !== "connected"} onClick={() => { setToolsOpen(false); setMcpDialog("settings"); }} />
                    <PhoneDialog getBridge={studio.getBridge} supported={Boolean(info?.features?.includes("phone-transfer"))} />
                    {SHARE_AVAILABLE ? <ToolMenuItem icon={Share2} label="Share project" description="Send an editable project with a private link." disabled={!doc?.project || status !== "connected"} onClick={() => { setToolsOpen(false); setShareOpen(true); }} /> : null}
                    <div className="flex items-center gap-3 rounded-xl px-3 py-3">
                      <ToolMenuLabel icon={History} label="Edit history" description="Undo or redo your latest changes." />
                      <div className="flex shrink-0 gap-1">
                        <HeaderButton label="Undo (Ctrl+Z)" onClick={studio.undo} disabled={!studio.canUndo}><Undo2 className="size-4" /></HeaderButton>
                        <HeaderButton label="Redo (Ctrl+Shift+Z)" onClick={studio.redo} disabled={!studio.canRedo}><Redo2 className="size-4" /></HeaderButton>
                      </div>
                    </div>
                    <Separator className="my-3" />
                    <div className="flex items-center gap-3 px-3 py-2">
                      <ToolMenuLabel icon={Palette} label="Theme" description="Make the studio light or dark." />
                      <ThemeToggle />
                    </div>
                  </div>
                </ScrollArea>
              </SheetContent>
            </Sheet>
            <Sheet open={rendersOpen} onOpenChange={setRendersOpen}>
              <SheetTrigger asChild>
                <Button type="button" variant="ghost" size="sm" disabled={!doc}><Film /> Renders</Button>
              </SheetTrigger>
              <SheetContent side="right" className="h-dvh w-full p-0 sm:max-w-md">
                <SheetHeader className="gap-2 border-b p-5 pr-10">
                  <SheetTitle className="text-lg leading-none">Renders</SheetTitle>
                  <SheetDescription>Finished videos for {activeCutName || "this project"}. Preview, download, or open a file.</SheetDescription>
                </SheetHeader>
                <ScrollArea className="flex min-h-0 flex-col flex-1" viewportClassName="min-h-0 overscroll-contain [&>div]:!block">
                  {doc ? <RendersPanel key={doc.slug} doc={doc} assets={studio.assets} getBridge={studio.getBridge} onExport={() => { setRendersOpen(false); setExportOpen(true); }} /> : null}
                </ScrollArea>
              </SheetContent>
            </Sheet>
            <RolinoButton disabled={!doc?.project || status !== "connected"} onClick={() => doc && setMcpDialog({ chat: chatSlug, slug: doc.slug })} />
            <ConnectionBadge
              helperVersion={info?.version ?? null}
              status={status}
              working={Boolean(chat.running)}
              onReconnect={studio.reconnect}
            />
            {exporting ? (
              <TooltipHint content="Export in progress. Click to see details or cancel.">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setExportOpen(true)}
                  className="relative w-36 overflow-hidden text-xs font-bold"
                >
                  <span
                    className="absolute inset-y-0 left-0 bg-primary/20 transition-[width] duration-300"
                    style={{ width: `${exportPercent}%` }}
                    aria-hidden="true"
                  />
                  <Loader2 className="relative animate-spin" />
                  <span className="relative truncate tabular-nums">
                    {exporting.stage === "installing"
                      ? "Installing…"
                      : `${exporting.variant} ${exportPercent}%`}
                  </span>
                </Button>
              </TooltipHint>
            ) : (
              <Button
                type="button"
                onClick={() => setExportOpen(true)}
                disabled={!doc?.project || !loaded}
                className="bg-foreground text-xs font-bold text-background hover:bg-foreground/90"
              >
                <Download /> Export
              </Button>
            )}
          </div>
        </header>
        {info?.features?.includes("release-videos") ? <ReleaseVideoStatus slug={doc?.slug ?? null} bridge={studio.getBridge()} /> : null}

        <div className="studio-body flex min-h-0 flex-1">
        <div className="studio-workspace flex min-h-0 min-w-0 flex-1 gap-2 px-2">
          {simple && blankVideo && !chat.running ? <div className="empty-project-scene" aria-hidden="true"><CreativeIdeas scene /></div> : null}
            <aside
              className={cn(
                PANEL,
                "studio-chat-panel flex w-[340px] shrink-0 flex-col lg:w-[380px]",
                !simple && "max-w-[calc(100vw-50px)]",
                !simple && !chatOpen && "hidden",
                simple && !doc && "hidden",
              )}
            >
              {doc && (
                <div className="shrink-0 truncate border-b px-3 py-2 text-xs text-muted-foreground" title={activeCutName}>
                  Chat about <strong className="text-foreground">{activeCutName}</strong>
                </div>
              )}
              <ChatPanel
                // Each project keeps its own draft.
                key={chatSlug}
                composer={composer}
                simple={simple}
                externalUploading={uploadCounts[chatSlug] ?? 0}
                hasVideo={Boolean(doc?.layers?.tracks.some((track) => track.clips.length > 0))}
                hasLaunchMedia={hasProjectLaunchMedia(studio.assets)}
                onDraw={() => { playerRef.current?.pause(); setDrawingOpen((open) => !open); }}
                drawingOpen={drawingOpen}
                drawingAvailable={Boolean(loaded && !blankVideo)}
                onRecord={() => setRecordOpen(true)}
                selectedStyle={selectedStyle}
                selectedMusic={selectedMusic}
                onClearMusic={() => selectMusic(null)}
                onOpenMusic={() => musicSidebar.current?.open()}
                onClearStyle={() => selectStyle(null)}
                onOpenStyles={() => { setStagingStyle(true); setStylesOpen(true); }}
                onSaveStyle={() => setSaveStyleOpen(true)}
                saveStyleDisabled={readOnly || Boolean(chat.running)}
                onOpenStyleSpy={() => setStyleSpyOpen(true)}
                slug={doc?.slug ?? null}
                chat={chat}
                agent={agent}
                agents={agentPickable ? agents : []}
                onAgentChange={agentChoiceStore.set}
                model={model}
                onModelChange={modelChoiceStore.set}
                efforts={efforts}
                effort={effort}
                onEffortChange={effortChoiceStore.set}
                disabled={status !== "connected" || !doc}
                references={chatReferences}
                onReferencesChange={setChatReferences}
                frameStore={frameStore}
                fps={doc?.project?.fps ?? 30}
                selectionCount={selection.length}
                onSend={async (text, options) => {
                  const instructions = [text];
                  if (selectedStyle) instructions.push(`Use the ${selectedStyle.name} style for this video. Follow STYLES.md for graphics, captions, and camera moves. Set the project style to ${selectedStyle.id}.`);
                  if (selectedMusic) instructions.push(selectedMusic.id === "auto" ? "Choose suitable background music from the Agentcut music catalog for this video. Use the music catalog and add catalog music tools, and balance the music under speech." : `Use the Agentcut catalog song \"${selectedMusic.name}\" (id: ${selectedMusic.id}) as background music for this video. Import it with the add catalog music tool and balance it under speech.`);
                  await sendChat(instructions.join("\n\n"), options);
                  setStylesBySlug((all) => all[chatSlug] === selectedStyle ? { ...all, [chatSlug]: null } : all);
                  setMusicBySlug((all) => all[chatSlug] === selectedMusic ? { ...all, [chatSlug]: null } : all);
                }}
                onCancel={() => void studio.cancelChat()}
                onReset={() => void studio.resetChat()}
                onEditQueued={studio.editQueued}
                onRemoveQueued={(id) => void studio.removeQueued(id)}
                onRunQueuedNow={(id) => void studio.runQueuedNow(id)}
              />
            </aside>
          {!simple && doc?.project ? (
            // Keep the style actions within the upper pane as the timeline grows.
            <StyleActionRail>
                <StylesTab
                  onSave={() => setSaveStyleOpen(true)}
                  saveDisabled={readOnly || Boolean(chat.running)}
                  style={currentStyle}
                  onClick={() => setStylesOpen(true)}
                />
                <StyleSpyTab onClick={() => setStyleSpyOpen(true)} />
                <CinematicTab onClick={() => setCinematicOpen(true)} />
            </StyleActionRail>
          ) : null}
          <main className={cn(PANEL, "studio-stage flex min-w-0 flex-1 flex-col", simple && blankVideo && !chat.running && "studio-stage-empty")}>
            {simple && doc?.project ? <VideoFormatPicker key={doc.slug} project={doc.project} variant={variant} disabled={status !== "connected" || Boolean(chat.running)} onSave={async (project) => {
              const bridge = studio.getBridge();
              if (!bridge) throw new Error("The studio helper is not connected.");
              await bridge.request("studio.project.write", { slug: doc.slug, project });
              await studio.syncProject();
            }} onChange={(next) => { if (studio.getDoc()?.slug === doc.slug) studio.setVariant(next); }} /> : null}
            <div className="studio-stage-toolbar flex h-8 shrink-0 items-center gap-1 border-b border-border/60 px-2">
              <HeaderButton
                label={chatOpen ? "Hide chat" : "Show chat"}
                onClick={() => setChatOpen((v) => !v)}
                small
              >
                {chatOpen ? (
                  <PanelLeftClose className="size-3.5" />
                ) : (
                  <PanelLeftOpen className="size-3.5" />
                )}
              </HeaderButton>
              <span className="text-[11px] text-muted-foreground">
                {studio.bundle
                  ? studio.bundle.ok
                    ? `${studio.bundle.scenes.length} scene${studio.bundle.scenes.length === 1 ? "" : "s"} · built in ${studio.bundle.durationMs} ms`
                    : "Build error"
                  : ""}
              </span>
              <span className="ml-auto" />
              <HeaderButton
                label={inspectorOpen ? "Hide panel" : "Show panel"}
                onClick={() => setInspectorOpen((v) => !v)}
                small
              >
                {inspectorOpen ? (
                  <PanelRightClose className="size-3.5" />
                ) : (
                  <PanelRightOpen className="size-3.5" />
                )}
              </HeaderButton>
            </div>
            {studio.previewRequest ? (
              <PreviewRequestBar
                name={
                  studio.projects.find((p) => p.slug === studio.previewRequest)
                    ?.name ?? studio.previewRequest
                }
                onOpen={() => void studio.openProject(studio.previewRequest!)}
                onDecline={studio.declinePreviewRequest}
              />
            ) : null}
            {showCanvas && doc && studio.getBridge() && <div className="min-h-0 flex-1">
              <ClipCanvas thumbSource={thumbSource} layers={doc.layers} deleteCut={studio.deleteProject} activeSize={doc.project?.variants[variant]} slug={doc.slug} bridge={studio.getBridge()!} revision={studio.projects} assets={studio.assets} layersHash={doc.layersHash}
                open={studio.openProject} preview={(slug, bounds) => { setPreviewOrigin(bounds); setCanvasOpen(false); setPlayRequested(slug); }} flush={studio.flushCut} getActive={() => studio.getDoc()?.slug}
                upload={async files => {
                  const { failed } = await uploadChatFiles(doc.slug, files, "assets/canvas-sources");
                  if (failed.length) toast.error(uploadFailureMessage(files.length, failed));
                  await studio.refreshAssets();
                }} />
            </div>}
            <div className={cn("min-h-0 flex-1", showCanvas && "hidden")}>
              {simple && doc && blankVideo && !chat.running ? (
                <SimpleVideoInput key={doc.slug} disabled={status !== "connected"} onRecord={() => setRecordOpen(true)} onFiles={async (files) => {
                  setUploadCounts((counts) => ({ ...counts, [doc.slug]: (counts[doc.slug] ?? 0) + 1 }));
                  try {
                  const { added, failed } = await uploadChatFiles(doc.slug, files);
                  setChatReferences((current) => [...current.filter((r) => !added.some((a) => a.path === r.path)), ...added]);
                  if (failed.length) toast.error(uploadFailureMessage(files.length, failed));
                  await studio.refreshAssets();
                  const video = added.find((item) => item.kind === "video");
                  if (video && studio.getDoc()?.slug === doc.slug) {
                    try {
                      const { mediaInfo } = await import("@/lib/studio/audio/media-info");
                      const media = await mediaInfo(studioFileUrl(doc.slug, video.path), video.path, doc.project?.fps ?? 30);
                      if ("frames" in media && typeof media.frames === "number") await addTake(video.path, { seconds: media.frames / (doc.project?.fps ?? 30), startSeconds: 0 });
                    } catch (error) { toast.error(`File saved. Preview could not load: ${error instanceof Error ? error.message : String(error)}`); }
                  }
                  } finally {
                    setUploadCounts((counts) => ({ ...counts, [doc.slug]: Math.max(0, (counts[doc.slug] ?? 1) - 1) }));
                  }
                }} />
              ) : doc ? (
                <StudioPreview
                  cardOrigin={showCanvas ? undefined : previewOrigin}
                  simple={simple}
                  doc={doc}
                  loaded={loaded}
                  bundle={studio.bundle}
                  moduleError={studio.moduleError}
                  variant={variant}
                  frameStore={frameStore}
                  previewPerf={studio.previewPerf}
                  playerRef={playerRef}
                  scrubber={scrubber}
                  scrubPictures={scrubPictures}
                  previewProxies={proxies.player}
                  selection={selection}
                  playing={playing}
                  onPlayingChange={setPlaying}
                  editing={Boolean(chat.running)}
                  workingAgentName={workingAgentName}
                  edit={
                    readOnly
                      ? undefined
                      : { onSelect: setSelection, onCommit: studio.commitLayers }
                  }
                  draw={
                    readOnly
                      ? undefined
                      : {
                          open: drawingOpen,
                          onOpenChange: setDrawingOpen,
                          busy: Boolean(chat.running),
                          disabled: status !== "connected",
                          onSend: askWithDrawing,
                        }
                  }
                />
              ) : (
                <EmptyState
                  opening={studio.opening}
                  onNew={() => setNewProjectOpen(true)}
                />
              )}
            </div>
          </main>
          {!simple && inspectorOpen && doc ? (
            <aside className={cn(PANEL, "w-[340px] shrink-0 xl:w-[360px]")}>
              <StudioInspector
                getDoc={studio.getDoc}
                doc={doc}
                variant={variant}
                selection={selection}
                assets={studio.assets}
                library={studio.library}
                frameStore={frameStore}
                colorTools={colorTools}
                readOnly={readOnly}
                onPreview={studio.previewLayers}
                onCommit={studio.commitLayers}
                onSelect={setSelection}
                onSaveProject={(project) => void studio.saveProject(project)}
                onAssetsChanged={() => void studio.refreshAssets()}
                chatBusy={Boolean(chat.running)}
                chatDisabled={status !== "connected"}
                onAskClaude={(asset, text) =>
                  sendChat(text, {
                    attachFrame: false,
                    references: [referenceFromAsset(asset)],
                  })
                }
                onAskText={(text) => sendChat(text, { attachFrame: false })}
                getBridge={studio.getBridge}
                onExport={() => setExportOpen(true)}
                stylesSupported={stylesSupported}
                onOpenStyles={() => setStylesOpen(true)}
                onMentionAsset={(asset) => {
                  const reference = referenceFromAsset(asset);
                  setChatOpen(true);
                  setChatReferences((list) =>
                    list.some((r) => r.path === reference.path)
                      ? list
                      : [...list, reference],
                  );
                }}
              />
            </aside>
          ) : null}
        </div>
        <MusicSidebar ref={musicSidebar} projectKey={doc?.slug} selected={selectedMusic} onSelect={selectMusic} />
        </div>

        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize timeline"
          className={cn("group flex h-2 shrink-0 touch-none select-none cursor-row-resize items-center justify-center", simple && "hidden")}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0 || !timelinePanel.current) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            const height = timelinePanel.current.getBoundingClientRect().height;
            resizeRef.current = { pointer: event.pointerId, startY: event.clientY, startHeight: height, height };
          }}
          onPointerMove={event => {
            const drag = resizeRef.current;
            if (!drag || drag.pointer !== event.pointerId || !timelinePanel.current) return;
            drag.height = Math.max(140, Math.min(window.innerHeight * 0.7, drag.startHeight + drag.startY - event.clientY));
            // Only layout changes while dragging. Commit the editor preference on release.
            timelinePanel.current.style.height = drag.height + "px";
          }}
          onLostPointerCapture={event => finishResize(event.pointerId)}
          onPointerUp={event => finishResize(event.pointerId)}
          onPointerCancel={event => finishResize(event.pointerId)}
        >
          <span className="h-1 w-12 rounded-full bg-border transition-colors group-hover:bg-primary/60" />
        </div>
        <div
          className={cn(PANEL, "mx-2 mb-2 shrink-0", simple && "hidden")}
          ref={timelinePanel}
          style={{ height: timelineHeight }}
        >
          {doc?.layers && doc.project ? (
            <TimelineThumbs.Provider value={thumbSource}>
              <StudioTimeline
                layers={doc.layers}
                slug={doc.slug}
                fps={doc.project.fps}
                durationInFrames={doc.project.durationInFrames}
                frameStore={frameStore}
                selection={selection}
                onSelect={setSelection}
                onSeek={seek}
                onScrubStart={() => scrubber.begin()}
                onScrubEnd={() => scrubber.end()}
                onPreview={studio.previewLayers}
                onCommit={studio.commitLayers}
                onSplit={split}
                onDelete={remove}
                onDuplicate={duplicate}
                flashClipIds={studio.flashClipIds}
                readOnly={readOnly}
                askBusy={Boolean(chat.running)}
                askDisabled={status !== "connected"}
                pendingAsks={pendingAsks}
                onAskAt={async (frame, text) => {
                  const fps = doc.project?.fps ?? 30;
                  // The time goes in the message itself, so it's exact even if the playhead moves on.
                  await askAt(
                    frame,
                    `[At ${formatFrameTime(frame, fps)} · frame ${frame}] ${text}`,
                  );
                  setPendingAsks((list) => [...list, { frame, text }]);
                }}
              />
            </TimelineThumbs.Provider>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              The timeline appears when a project is open.
            </div>
          )}
        </div>

        {doc?.project ? (
          <Recorder
            key={`record-${doc.slug}`}
            open={recordOpen}
            onOpenChange={setRecordOpen}
            slug={doc.slug}
            frame={
              doc.project.variants[variant] ??
              doc.project.variants[doc.project.defaultVariant] ?? {
                width: 1920,
                height: 1080,
              }
            }
            disabled={readOnly}
            onAdd={addTake}
          />
        ) : null}
        {doc?.project ? (
          <StyleSpy
            key={`style-spy-${doc.slug}`}
            agent={agentPickable ? agent?.id : undefined}
            model={model}
            effort={effort}
            open={styleSpyOpen}
            onOpenChange={setStyleSpyOpen}
            slug={doc.slug}
            assets={studio.assets}
            blank={
              !doc.layers?.tracks.some((track) => track.clips.length > 0) &&
              !studio.assets.some(
                (a) =>
                  a.kind !== "other" && !a.path.startsWith("assets/references/"),
              )
            }
            disabled={readOnly || status !== "connected"}
            running={!chatIdle}
            getBridge={studio.getBridge}
            onSend={async (text) => {
              setChatOpen(true);
              await sendChat(text, { attachFrame: false });
            }}
          />
        ) : null}
        {doc?.project ? (
          <Cinematic
            key={`cinematic-${doc.slug}`}
            open={cinematicOpen}
            onOpenChange={setCinematicOpen}
            slug={doc.slug}
            assets={studio.assets}
            hasTake={
              doc.layers?.tracks.some(
                (track) =>
                  /cinematic/i.test(`${track.id} ${track.name ?? ""}`) &&
                  track.clips.length > 0,
              ) ?? false
            }
            disabled={readOnly || status !== "connected"}
            running={!chatIdle}
            helperUpdate={
              info?.version &&
              isOlderVersion(info.version, CINEMATIC_HELPER_VERSION)
                ? `Cinematic Mode needs helper ${CINEMATIC_HELPER_VERSION} or newer (you have ${info.version}). ${UPDATE_HELPER}`
                : null
            }
            onSend={async (text) => {
              // The controller skips a send without a helper or a project, without an error:
              // fail here so the dialog doesn't report a request that never left.
              if (status !== "connected" || !doc)
                throw new Error("The studio helper isn't connected.");
              setChatOpen(true);
              await sendChat(text, { attachFrame: false });
            }}
          />
        ) : null}
        {doc?.project ? (
          <StylesGallery
            onDeleteStyle={async (id) => {
              const bridge = studio.getBridge();
              if (!bridge) throw new Error("Connect the helper to delete a style.");
              await bridge.request("studio.editingStyles.delete", { id });
              toast("Saved editing style deleted.");
            }}
            key={doc.slug}
            onSaveCurrentStyle={() => { setStylesOpen(false); setStagingStyle(false); setSaveStyleOpen(true); }}
            communityFocus={communityFocus}
            onCommunityFocusHandled={communityFocusHandled}
            communitySupported={communitySupported}
            communityHint={communityHint}
            onInstallCommunity={async ({ entry, prompt, catalog }) => {
              const bridge = studio.getBridge();
              if (!bridge) throw new Error("Connect the helper to add a style.");
              const file = (path: string) => communityFileUrl(path, catalog);
              return bridge.request<{ id: string; existing: boolean }>("studio.editingStyles.install", {
                id: entry.id,
                name: entry.name,
                description: entry.description,
                prompt,
                sha256: entry.promptSha256,
                revision: entry.revision,
                author: entry.author,
                tags: entry.tags,
                catalog,
                poster: file(entry.poster),
                demo: entry.demo ? file(entry.demo) : null,
              });
            }}
            onMakeStyleDemo={async (id, input) => {
              const bridge = studio.getBridge();
              if (!bridge) throw new Error("Connect the helper to make a demo.");
              await bridge.request("studio.editingStyles.demo", { id, ...input }, 6 * 60 * 1000);
              toast("Demo saved with the style.");
            }}
            onLoadRenders={loadRenderGroups}
            onSelect={simple || stagingStyle ? selectStyle : undefined}
            open={stylesOpen}
            onOpenChange={(open) => { setStylesOpen(open); if (!open) setStagingStyle(false); }}
            currentStyle={doc.project.style}
            supported={stylesSupported}
            readOnly={readOnly}
            chatDisabled={status !== "connected" || Boolean(chat.running)}
            onUse={useStyle}
            onRestyle={(style) => void restyle(style)}
            slug={doc.slug}
            library={studio.library}
            assets={studio.assets}
            onSend={async (text) => {
              setChatOpen(true);
              await sendChat(text, { attachFrame: false });
            }}
          />
        ) : null}
        {doc?.project ? (
          <SaveEditingStyle key={`save-style-${doc.slug}`} open={saveStyleOpen} onOpenChange={setSaveStyleOpen}
            slug={doc.slug} disabled={readOnly || Boolean(chat.running)} onSend={async (text) => {
              setChatOpen(true);
              await sendChat(text, { attachFrame: false });
              toast("Save request sent. Follow progress in chat. The style will appear in Saved editing styles when ready.");
            }} />
        ) : null}
        {doc?.project ? (
          <ExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            doc={doc}
            loaded={loaded}
            assets={studio.assets}
            currentVariant={variant}
            coverFrame={frameStore.get()}
            job={studio.exportJob}
            setJob={studio.setExportJob}
            getBridge={studio.getBridge}
            flush={studio.flushWrite}
            qualitySupported={Boolean(info?.features?.includes("export-quality"))}
            resolutionSupported={Boolean(info?.features?.includes("export-resolution"))}
            fourKSupported={Boolean(info?.features?.includes("export-4k"))}
            workspace={info?.workspace}
            onSaveProject={async (project) => {
              const bridge = studio.getBridge();
              if (!bridge) throw new Error("The studio helper is not connected.");
              await bridge.request("studio.project.write", { slug: doc.slug, project });
              await studio.syncProject();
            }}
          />
        ) : null}
        {doc?.project && SHARE_AVAILABLE ? (
          <ShareDialog
            key={`share-${doc.slug}`}
            open={shareOpen}
            onOpenChange={setShareOpen}
            slug={doc.slug}
            name={doc.project.name}
            helperVersion={info?.version ?? null}
            supported={shareSupported}
            getBridge={studio.getBridge}
          />
        ) : null}
        <TranscriptionDialog open={transcriptionOpen} onOpenChange={setTranscriptionOpen} getBridge={studio.getBridge} />
        <VoicesDialog
          open={voicesOpen}
          onOpenChange={setVoicesOpen}
          getBridge={studio.getBridge}
          slug={doc?.slug ?? null}
          onGenerated={() => void studio.refreshAssets()}
        />
        <ConfirmHost />
        <DeleteProjectDialog
          project={projectToDelete}
          isOpen={projectToDelete?.slug === doc?.slug}
          onClose={() => setProjectToDelete(null)}
          onDelete={async slug => { await studio.deleteProject(slug); }}
        />
        <NewProjectDialog
          open={newProjectOpen}
          folderDate={newProjectDate}
          onOpenChange={value => { setNewProjectOpen(value); if (!value) setNewProjectDate(undefined); }}
          onCreate={async (name, vertical) => {
            await studio.createProject(name, { vertical, folderDate: newProjectDate ?? localDateKey() });
            setNewProjectDate(undefined);
            setNewProjectOpen(false);
          }}
        />
      </div>
      {incomingShareUi}
      </RolinoContext.Provider>
    </StudioAgentContext.Provider>
  );
}

function HeaderButton({
  label,
  onClick,
  disabled,
  small,
  children,
}: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={small ? "icon-xs" : "icon"}
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          className="text-muted-foreground"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ConnectionBadge({
  helperVersion,
  status,
  working,
  onReconnect,
}: {
  helperVersion: string | null;
  status: string;
  working: boolean;
  onReconnect(): void;
}) {
  const agentName = useAgentName();
  const connected = status === "connected";
  const outdated =
    connected &&
    helperVersion !== null &&
    isOlderVersion(helperVersion, MIN_HELPER_VERSION);
  if (outdated) {
    return (
      <TooltipHint content={`Your helper is ${helperVersion}; this editor needs ${MIN_HELPER_VERSION} or newer. ${UPDATE_HELPER}`}>
        <span tabIndex={0}
          className="flex h-9 items-center gap-2 rounded-md border border-amber-500/50 px-3 text-xs font-semibold"
        >
          <span className="relative inline-flex size-2.5 rounded-full bg-amber-500" />
          <span className="hidden sm:inline">Update helper</span>
        </span>
      </TooltipHint>
    );
  }
  return (
    <TooltipHint content={
        connected
          ? `Connected to the studio helper on this computer${helperVersion ? ` (${helperVersion})` : ""}`
          : "Click to reconnect"
      }>
      <Button variant="outline" size="sm"
        type="button"
        onClick={connected ? undefined : onReconnect}
        className={cn(
          "shadow-none",
          "flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-semibold",
          connected
            ? "border-emerald-500/40 hover:bg-background"
            : "border-amber-500/50 hover:bg-muted",
        )}
      >
        <span className="relative flex size-2.5">
          {working ? (
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          ) : null}
          <span
            className={cn(
              "relative inline-flex size-2.5 rounded-full",
              connected ? "bg-emerald-500" : "bg-amber-500",
            )}
          />
        </span>
        <span className="hidden sm:inline">
          {connected
            ? working
              ? `${agentName} is working`
              : "Connected"
            : status === "taken"
              ? "In use by another tab"
              : "Reconnecting…"}
        </span>
      </Button>
    </TooltipHint>
  );
}

/** An agent working on another project needs the preview; it waits until the user opens it. */
function PreviewRequestBar({
  name,
  onOpen,
  onDecline,
}: {
  name: string;
  onOpen(): void;
  onDecline(): void;
}) {
  const agentName = useAgentName();
  return (
    <div className="flex items-center gap-2 border-b bg-muted/60 px-3 py-1.5 text-xs">
      <span className="min-w-0 flex-1 truncate">
        {agentName} is working on <strong>{name}</strong> and needs to see it.
      </span>
      <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onDecline}>
        Not now
      </Button>
      <Button size="sm" className="h-6 px-2 text-xs" onClick={onOpen}>
        Open
      </Button>
    </div>
  );
}

function EmptyState({ opening, onNew }: { opening: boolean; onNew(): void }) {
  if (!opening) return <CreativeStart onNew={onNew} />;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
        <span>Opening your project…</span>
    </div>
  );
}

/** Confirm before a project and all its files are removed from disk. */
function DeleteProjectDialog({
  project,
  isOpen,
  onClose,
  onDelete,
}: {
  project: ProjectSummary | null;
  /** It's the project on screen (the studio switches to another one first). */
  isOpen: boolean;
  onClose(): void;
  onDelete(slug: string): Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);
  return (
    <AlertDialog
      open={Boolean(project)}
      onOpenChange={(open) => {
        if (!open && !deleting) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{project?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the project folder from your computer: its scenes,
            voice, music, footage, renders and chat. It can&apos;t be undone.
            {isOpen ? " You'll switch to another project." : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={deleting}
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={async (event) => {
              // Keep the dialog open until the files are gone.
              event.preventDefault();
              if (!project) return;
              setDeleting(true);
              try {
                await onDelete(project.slug);
              } finally {
                setDeleting(false);
                onClose();
              }
            }}
          >
            {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Delete project
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function NewProjectDialog({
  open,
  folderDate,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  folderDate?: string;
  onOpenChange(open: boolean): void;
  onCreate(name: string, vertical: boolean): Promise<void>;
}) {
  const agentName = useAgentName();
  const [name, setName] = useState("");
  const [vertical, setVertical] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New video</DialogTitle>
          <DialogDescription>
            {folderDate ? `Date folder: ${dateLabel(folderDate)}. ` : ""}
            Every project has a wide (16:9) and a mobile (9:16) version.{" "}
            {agentName} can change this.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!name.trim() || busy) return;
            setBusy(true);
            try {
              await onCreate(name.trim(), vertical);
              setName("");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Launch video"
            aria-label="Video name"
          />
          <Label className="leading-normal select-auto font-normal flex items-center gap-2 text-sm">
            <Checkbox
              checked={vertical}
              onCheckedChange={(checked) => setVertical(checked === true)}
            />{" "}
            Mobile (9:16) is the main version
          </Label>
          <Button
            type="submit"
            disabled={!name.trim() || busy}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <FilePlus2 className="size-4" />
            )}{" "}
            Create
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Puts `label` in front of the tab title while set ("42% Exporting | Agentcut"), then restores it. */
function useTabTitleProgress(label: string | null) {
  const original = useRef<string | null>(null);
  useEffect(() => {
    if (label === null) {
      if (original.current !== null) {
        document.title = original.current;
        original.current = null;
      }
      return;
    }
    if (original.current === null) original.current = document.title;
    document.title = `${label} | Agentcut`;
  }, [label]);
  useEffect(
    () => () => {
      if (original.current !== null) document.title = original.current;
    },
    [],
  );
}
