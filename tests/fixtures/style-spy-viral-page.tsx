import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { StyleSpy } from "@/components/studio/StyleSpy";
import type { StudioBridge } from "@/lib/studio/bridge";

const listeners = new Map<string, Set<(data: unknown) => void>>();

function emit(event: string, data: unknown) {
  for (const fn of listeners.get(event) ?? []) fn(data);
}

let connected = false;
let lastSentPrompt = "";
let lastSearchParams: Record<string, unknown> | null = null;

const mockVideo = {
  id: "7300000000000000001",
  embedId: "7300000000000000001",
  url: "https://www.tiktok.com/@smallchef/video/7300000000000000001",
  authorHandle: "smallchef",
  authorDisplayName: "Small Chef",
  authorAvatarUrl: null,
  authorVerified: false,
  currentFollowers: 45_000,
  profileStatus: "loaded" as const,
  caption: "Homemade Dubai chocolate crunch test",
  views: 15_400_000,
  likes: 1_200_000,
  comments: 8_000,
  shares: 40_000,
  durationSeconds: 28,
  postedAt: "2026-11-20T12:00:00.000Z",
  thumbnailUrl: null,
};

const mockRecipe = {
  version: 3,
  summary: "Vertical 1080×1920 · 28s, 11 measured shots (2.5s avg).",
  source: {
    url: mockVideo.url,
    platform: "tiktok",
    videoId: mockVideo.id,
    creatorHandle: "smallchef",
    creatorDisplayName: "Small Chef",
    title: "Dubai chocolate",
    importedAt: "2026-12-09T12:00:00.000Z",
  },
  artifacts: {
    video: "assets/references/ref-1/video.mp4",
    reference: "assets/references/ref-1/reference.json",
    recipe: "assets/references/ref-1/recipe.json",
    sheet: "assets/references/ref-1/frames/sheet.jpg",
    framesCount: 12,
    motionSheets: [],
    transcript: "assets/references/ref-1/transcript.json",
  },
  evidence: {
    frames: "available" as const,
    motion: "unavailable" as const,
    audio: "available" as const,
    transcript: "available" as const,
    visualInspection: "agent_inspected" as const,
    notes: ["Visual details are confirmed during frame inspection."],
  },
  hook: {
    range: [0, 2.8] as [number, number],
    spokenOpening: "Why does this crunchy bar break the internet?",
    onScreenText: null,
    openingVisual: null,
    openingAudio: "Audio track present at opening.",
    mechanism: "curiosity",
    mechanismDetail: "Spoken opening poses a question.",
    confidence: "hypothesis" as const,
    expectation: "Promises an explanation.",
    payoffRange: [20, 28] as [number, number],
    evidenceBasis: ["measured opening shot timing", "transcribed opening speech"],
  },
  structure: {
    pattern: "unclear",
    patternDetail: null,
    confidence: "unclear" as const,
    hasCta: false,
    pacingNotes: "Moderate-to-brisk pacing: 11 shots across 28s (avg 2.5s/shot).",
    hypotheses: ["Observed pacing only."],
    beats: [
      { id: "b1", role: "opening", start: 0, end: 2.8, startFrame: 0, endFrame: 84, purpose: "Opening hook", shownOrCommunicated: "Hook", transitionToNext: "cut", evidence: "mixed" },
      { id: "b2", role: "payoff", start: 20, end: 28, startFrame: 600, endFrame: 840, purpose: "Payoff", shownOrCommunicated: "Result", transitionToNext: null, evidence: "measured" },
    ],
  },
  editingStyle: {
    framingAndComposition: "Vertical 1080×1920 (0.56:1)",
    shotLengths: { count: 11, durationSeconds: 28, averageSeconds: 2.5, minSeconds: 1.1, maxSeconds: 4.5, cutRatePerMinute: 23.6, rhythmSummary: "Brisk" },
    captions: { detected: true, bandRegions: [[0.1, 0.7, 0.8, 0.1]], switchCount: 18, placement: "lower third", typography: null, notes: null },
    layouts: [{ id: "L1", shots: ["s1", "s2"], description: null, trigger: null }],
    transitions: [],
    motionGraphics: { eventCount: 3, summary: "3 in-shot events." },
    color: null,
    musicAndSfx: "Audio present.",
    audioCaptionsCutsSync: "Available.",
    unmeasured: [],
  },
  observations: {
    measuredFacts: ["Duration: 28s."],
    visualAudioObservations: ["Transcribed opening."],
    interpretations: ["Observed timing only."],
  },
  adaptationGuidance: {
    hook: "Adapt mechanism.",
    structure: "Follow pacing.",
    editingStyle: "Apply layouts.",
    guardrails: ["Do not invent claims."],
  },
};

const fakeBridge = {
  on(event: string, fn: (data: unknown) => void) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(fn);
    return () => listeners.get(event)?.delete(fn);
  },
  async request(method: string, params: Record<string, unknown> = {}) {
    if (method === "studio.reference.jobs") return { jobs: [], browsers: ["chrome"] };
    if (method === "studio.monid.status") {
      return {
        connected,
        connecting: false,
        reconnectRequired: false,
        expiresAt: connected ? Date.now() + 300_000 : null,
        workspaceLabel: connected ? "Test Workspace" : null,
        lastError: null,
        signupUrl: "https://app.monid.ai/?aid=6SFIUG4I",
      };
    }
    if (method === "studio.monid.connect") {
      setTimeout(() => {
        connected = true;
        emit("studio.monid", {
          connected: true,
          connecting: false,
          reconnectRequired: false,
          expiresAt: Date.now() + 300_000,
          workspaceLabel: "Test Workspace",
          lastError: null,
          signupUrl: "https://app.monid.ai/?aid=6SFIUG4I",
        });
      }, 60);
      return {
        attemptId: "att-1",
        expiresAt: Date.now() + 600_000,
        status: {
          connected: false,
          connecting: true,
          reconnectRequired: false,
          expiresAt: null,
          workspaceLabel: null,
          lastError: null,
          signupUrl: "https://app.monid.ai/?aid=6SFIUG4I",
        },
      };
    }
    if (method === "studio.monid.disconnect") {
      connected = false;
      const status = {
        connected: false,
        connecting: false,
        reconnectRequired: false,
        expiresAt: null,
        workspaceLabel: null,
        lastError: null,
        signupUrl: "https://app.monid.ai/?aid=6SFIUG4I",
      };
      emit("studio.monid", status);
      return { disconnected: true, revokedRemotely: true, status };
    }
    if (method === "studio.monid.search" || method === "studio.monid.discover") {
      if (method === "studio.monid.discover") params = { ...params, ...(params.filters as Record<string, unknown>), query: params.prompt };
      lastSearchParams = params;
      return {
        query: String(params.query ?? ""),
        filters: {
          sortBy: params.sortBy ?? "most-liked",
          postedWithin: params.postedWithin ?? "any",
          minViews: params.minViews ?? null,
          maxFollowers: params.maxFollowers ?? null,
          limit: 20,
        },
        fetchedCandidates: 20,
        afterViewsFilter: 5,
        matchedCount: 1,
        profilesFetched: 5,
        profilesUnavailable: 0,
        excludedUnknownFollowers: 0,
        partial: false,
        warnings: [],
        cachedSearch: false,
        searchedAt: "2026-12-09T12:00:00.000Z",
        items: [mockVideo],
      };
    }
    if (method === "studio.reference.import") {
      const job = {
        id: "ref-1",
        slug: "demo",
        url: String(params.url ?? ""),
        browser: null,
        stage: "downloading" as const,
        progress: 0.5,
      };
      setTimeout(() => {
        emit("studio.reference", {
          ...job,
          stage: "ready",
          progress: null,
          path: "assets/references/ref-1/video.mp4",
          dir: "assets/references/ref-1",
        });
      }, 60);
      return job;
    }
    if (method === "studio.reference.analyze") {
      return { recipe: mockRecipe, recipePath: "assets/references/ref-1/recipe.json", reused: false };
    }
    return {};
  },
} as unknown as StudioBridge;

function App() {
  const [open, setOpen] = useState(true);
  const [blank, setBlank] = useState(false);
  const bridgeRef = useRef(fakeBridge);
  (window as unknown as Record<string, unknown>).__test = {
    getLastPrompt: () => lastSentPrompt,
    getLastSearch: () => lastSearchParams,
    setBlank: (v: boolean) => setBlank(v),
    setOpen: (v: boolean) => setOpen(v),
  };
  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background p-4 text-foreground">
        <StyleSpy
          open={open}
          onOpenChange={setOpen}
          slug="demo"
          assets={[]}
          blank={blank}
          disabled={false}
          running={false}
          getBridge={() => bridgeRef.current}
          onSend={async (text) => {
            lastSentPrompt = text;
          }}
        />
      </div>
    </TooltipProvider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
