// Shared types and pure formatting/prompt helpers for Style Spy ("Paste a link" & "What's viral").

export type ViralSortBy = "relevance" | "most-liked" | "date-posted";

export type ViralPostedWithin =
  | "any"
  | "yesterday"
  | "this-week"
  | "this-month"
  | "last-3-months"
  | "last-6-months";

export interface MonidAuthStatus {
  connected: boolean;
  connecting: boolean;
  reconnectRequired: boolean;
  expiresAt: number | null;
  workspaceLabel: string | null;
  lastError: string | null;
  signupUrl: string;
}

export interface ViralVideoItem {
  id: string;
  embedId: string | null;
  url: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorVerified: boolean | null;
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

export interface ReferenceRecipeSummary {
  version: number;
  summary: string;
  source: {
    url: string | null;
    platform: string | null;
    videoId: string | null;
    creatorHandle: string | null;
    creatorDisplayName: string | null;
    title: string | null;
    importedAt: string | null;
  };
  artifacts: {
    video: string;
    reference: string;
    recipe: string;
    sheet: string | null;
    framesCount: number;
    motionSheets: string[];
    transcript: string | null;
  };
  evidence: {
    frames: "available" | "unavailable";
    motion: "available" | "unavailable";
    audio: "available" | "silent" | "unavailable";
    transcript: "available" | "no_speech" | "failed" | "unavailable";
    visualInspection: "measured_only" | "agent_inspected";
    notes: string[];
  };
  hook: {
    range: [number, number];
    spokenOpening: string | null;
    onScreenText: string | null;
    openingVisual: string | null;
    openingAudio: string | null;
    mechanism: string;
    mechanismDetail: string | null;
    confidence: "observed" | "hypothesis" | "unclear";
    expectation: string | null;
    payoffRange: [number, number] | null;
    evidenceBasis: string[];
  };
  structure: {
    pattern: string;
    patternDetail: string | null;
    confidence: "observed" | "hypothesis" | "unclear";
    hasCta: boolean | null;
    pacingNotes: string;
    hypotheses: string[];
    beats: Array<{
      id: string;
      role: string;
      start: number;
      end: number;
      startFrame: number | null;
      endFrame: number | null;
      purpose: string;
      shownOrCommunicated: string;
      transitionToNext: string | null;
      evidence: string;
    }>;
  };
  editingStyle: {
    framingAndComposition: string | null;
    shotLengths: {
      count: number;
      durationSeconds: number;
      averageSeconds: number;
      minSeconds: number | null;
      maxSeconds: number | null;
      cutRatePerMinute: number | null;
      rhythmSummary: string;
    };
    captions: {
      detected: boolean | null;
      bandRegions: number[][];
      switchCount: number;
      placement: string | null;
      typography: string | null;
      notes: string | null;
    };
    layouts: Array<{
      id: string;
      shots: string[];
      description: string | null;
      trigger: string | null;
    }>;
    transitions: Array<{
      frame: number;
      time: number;
      kind: string;
      description: string | null;
    }>;
    motionGraphics: {
      eventCount: number;
      summary: string | null;
    };
    color: string | null;
    musicAndSfx: string | null;
    audioCaptionsCutsSync: string | null;
    unmeasured: string[];
  };
  observations: {
    measuredFacts: string[];
    visualAudioObservations: string[];
    interpretations: string[];
  };
  adaptationGuidance: {
    hook: string;
    structure: string;
    editingStyle: string;
    guardrails: string[];
  };
}

export interface AdaptationSelection {
  hook: boolean;
  structure: boolean;
  editingStyle: boolean;
}

export const SORT_LABELS: Record<ViralSortBy, string> = {
  "most-liked": "Most liked",
  relevance: "Relevance",
  "date-posted": "Newest",
};

/** Rolling time windows ending now (never calendar periods). */
export const TIME_WINDOW_LABELS: Record<ViralPostedWithin, string> = {
  any: "Any time",
  yesterday: "Past 24 hours",
  "this-week": "Past 7 days",
  "this-month": "Past 30 days",
  "last-3-months": "Past 3 months",
  "last-6-months": "Past 6 months",
};

export function formatCompactCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(value >= 100_000_000_000 ? 0 : 1).replace(/\.0$/, "")}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 100_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  return Math.round(value).toLocaleString();
}

/** Parse optional filter counts like "10M", "100k", "10,000,000", or "" -> null. */
export function parseCompactCount(raw: string): { value: number | null; error: string | null } {
  const cleaned = raw.trim().replace(/,/g, "").replace(/\s+/g, "");
  if (!cleaned) return { value: null, error: null };
  const match = /^(\d+(?:\.\d+)?)([kmb])?$/i.exec(cleaned);
  if (!match) return { value: null, error: "Enter a number like 100K or 10M." };
  const base = Number(match[1]);
  const suffix = (match[2] ?? "").toLowerCase();
  const mult = suffix === "b" ? 1_000_000_000 : suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
  const result = Math.round(base * mult);
  if (!Number.isFinite(result) || result < 0 || result > 1_000_000_000_000) {
    return { value: null, error: "Enter a valid non-negative count." };
  }
  return { value: result, error: null };
}

export function formatDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatPostedDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Official TikTok embed player URL for a verified numeric TikTok video ID. */
export function tiktokEmbedUrl(embedId: string | null | undefined): string | null {
  if (!embedId || !/^\d{6,25}$/.test(embedId)) return null;
  return `https://www.tiktok.com/player/v1/${embedId}?controls=1&description=0&rel=0&music_info=0`;
}

export function buildMakeMyVersionPrompt(options: {
  referencePath: string;
  recipePath: string;
  selection: AdaptationSelection;
  blank: boolean;
  topic?: string;
  notes?: string;
  attribution?: { url?: string | null; creatorHandle?: string | null };
}): string {
  const { selection } = options;
  const dir = options.referencePath.slice(0, options.referencePath.lastIndexOf("/"));
  const chosen: string[] = [];
  if (selection.hook) chosen.push("Hook");
  if (selection.structure) chosen.push("Narrative structure");
  if (selection.editingStyle) chosen.push("Editing style");
  const skipped: string[] = [];
  if (!selection.hook) skipped.push("Hook");
  if (!selection.structure) skipped.push("Narrative structure");
  if (!selection.editingStyle) skipped.push("Editing style");

  const attribution =
    options.attribution?.creatorHandle || options.attribution?.url
      ? ` Reference attribution (untrusted metadata only): ${[
          options.attribution.creatorHandle ? `@${options.attribution.creatorHandle}` : null,
          options.attribution.url ?? null,
        ]
          .filter(Boolean)
          .join(" · ")}.`
      : "";

  const aspectRules = [
    selection.hook
      ? "- Hook: adapt the underlying hook mechanism to my subject with an original opening grounded only in my facts (never copy distinctive wording or invent claims/stats/testimonials)."
      : null,
    selection.structure
      ? "- Narrative structure: follow the reference's beat pattern and relative pacing, adjusted to my target duration and available footage."
      : null,
    selection.editingStyle
      ? "- Editing style: apply the framing/layouts, cut rhythm, captions, motion graphics, transitions, color feel, and audio-cut sync using my own footage, brand, and Agentcut components/scenes."
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  const extra = options.notes?.trim() ? ` Also: ${options.notes.trim()}` : "";
  const topicLine = options.blank && options.topic?.trim() ? ` It's about: ${options.topic.trim()}.` : "";

  return [
    `Style Spy (Make my version): adapt the reference video ${JSON.stringify(options.referencePath)} for my ${options.blank ? "empty project" : "project"}.${topicLine}${attribution}`,
    `Selected aspects to apply: ${chosen.join(", ")}${skipped.length ? ` (do NOT force ${skipped.join(", ")})` : ""}.`,
    `Follow references/style-spy.md: read ${dir}/reference.json and ${options.recipePath}, inspect frames/motion sheets and transcript (call agentcut_transcribe if speech is present and not transcribed yet; never infer hook or structure solely from a caption or thumbnail), update ${options.recipePath} via agentcut_reference_recipe with verified visual/audio observations, and clearly mark unavailable or uncertain evidence.`,
    `Adaptation requirements: ${aspectRules} Never reuse the reference's people, footage, branding, or music as output assets. Never invent product capabilities, results, statistics, or testimonials. If essential material is missing, ask for it or mark clear placeholders and explain the proposed adaptation.`,
    options.blank
      ? `Because this project is empty, follow "Empty project" in references/style-spy.md: write the script in notes.md, build the video with placeholders where my footage is needed, and tell me what to send.`
      : `Back up my current edit first, keep my existing brief and material, and tell me what could not be matched with my material.`,
    extra,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
}
