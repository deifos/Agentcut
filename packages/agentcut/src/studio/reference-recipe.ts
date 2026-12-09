import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { atomicWrite, projectDir, safeJoin, StudioError } from "./projects.js";
import type { ReferenceAnalysis, ReferenceAudioProbe, ReferenceDiscoveryMetadata } from "./references.js";
import type { Transcript } from "./transcription/types.js";
import type { WorkspacePaths } from "./workspace.js";

export const RECIPE_SCHEMA_VERSION = 3;

export const HOOK_MECHANISMS = [
  "curiosity",
  "promise",
  "problem",
  "surprise",
  "demonstration",
  "contrast",
  "other",
  "unclear",
] as const;

export const STRUCTURE_PATTERNS = [
  "problem-demo-result",
  "before-after",
  "list-countdown",
  "tutorial",
  "reveal",
  "repeating-loop",
  "other",
  "unclear",
] as const;

export const BEAT_ROLES = [
  "opening",
  "setup",
  "progression",
  "payoff",
  "cta",
  "other",
] as const;

export const referenceRecipeSchema = z.object({
  version: z.literal(RECIPE_SCHEMA_VERSION),
  summary: z.string().min(1).max(2000),
  source: z.object({
    url: z.string().nullable(),
    platform: z.string().nullable(),
    videoId: z.string().nullable(),
    creatorHandle: z.string().nullable(),
    creatorDisplayName: z.string().nullable(),
    title: z.string().nullable(),
    importedAt: z.string().nullable(),
    discovery: z
      .object({
        provider: z.string().optional(),
        query: z.string().optional(),
        views: z.number().nullable().optional(),
        likes: z.number().nullable().optional(),
        comments: z.number().nullable().optional(),
        shares: z.number().nullable().optional(),
        currentFollowers: z.number().nullable().optional(),
        postedAt: z.string().nullable().optional(),
        discoveredAt: z.string().optional(),
      })
      .optional(),
  }),
  artifacts: z.object({
    video: z.string(),
    reference: z.string(),
    recipe: z.string(),
    sheet: z.string().nullable(),
    framesCount: z.number().int().min(0),
    motionSheets: z.array(z.string()),
    transcript: z.string().nullable(),
  }),
  evidence: z.object({
    frames: z.enum(["available", "unavailable"]),
    motion: z.enum(["available", "unavailable"]),
    audio: z.enum(["available", "silent", "unavailable"]),
    transcript: z.enum(["available", "no_speech", "failed", "unavailable"]),
    visualInspection: z.enum(["measured_only", "agent_inspected"]),
    notes: z.array(z.string()),
  }),
  hook: z.object({
    range: z.tuple([z.number().min(0), z.number().min(0)]),
    spokenOpening: z.string().nullable(),
    onScreenText: z.string().nullable(),
    openingVisual: z.string().nullable(),
    openingAudio: z.string().nullable(),
    mechanism: z.enum(HOOK_MECHANISMS),
    mechanismDetail: z.string().nullable(),
    confidence: z.enum(["observed", "hypothesis", "unclear"]),
    expectation: z.string().nullable(),
    payoffRange: z.tuple([z.number().min(0), z.number().min(0)]).nullable(),
    evidenceBasis: z.array(z.string()),
  }),
  structure: z.object({
    pattern: z.enum(STRUCTURE_PATTERNS),
    patternDetail: z.string().nullable(),
    confidence: z.enum(["observed", "hypothesis", "unclear"]),
    hasCta: z.boolean().nullable(),
    pacingNotes: z.string(),
    hypotheses: z.array(z.string()),
    beats: z.array(
      z.object({
        id: z.string().min(1),
        role: z.enum(BEAT_ROLES),
        start: z.number().min(0),
        end: z.number().min(0),
        startFrame: z.number().int().min(0).nullable(),
        endFrame: z.number().int().min(0).nullable(),
        purpose: z.string(),
        shownOrCommunicated: z.string(),
        transitionToNext: z.string().nullable(),
        evidence: z.enum(["measured", "transcript", "visual", "mixed", "uncertain"]),
      }),
    ),
  }),
  editingStyle: z.object({
    framingAndComposition: z.string().nullable(),
    shotLengths: z.object({
      count: z.number().int().min(0),
      durationSeconds: z.number().min(0),
      averageSeconds: z.number().min(0),
      minSeconds: z.number().min(0).nullable(),
      maxSeconds: z.number().min(0).nullable(),
      cutRatePerMinute: z.number().min(0).nullable(),
      rhythmSummary: z.string(),
    }),
    captions: z.object({
      detected: z.boolean().nullable(),
      bandRegions: z.array(z.array(z.number())),
      switchCount: z.number().int().min(0),
      placement: z.string().nullable(),
      typography: z.string().nullable(),
      notes: z.string().nullable(),
    }),
    layouts: z.array(
      z.object({
        id: z.string(),
        shots: z.array(z.string()),
        description: z.string().nullable(),
        trigger: z.string().nullable(),
      }),
    ),
    transitions: z.array(
      z.object({
        frame: z.number().int().min(0),
        time: z.number().min(0),
        kind: z.string(),
        description: z.string().nullable(),
      }),
    ),
    motionGraphics: z.object({
      eventCount: z.number().int().min(0),
      summary: z.string().nullable(),
    }),
    color: z.string().nullable(),
    musicAndSfx: z.string().nullable(),
    audioCaptionsCutsSync: z.string().nullable(),
    unmeasured: z.array(z.string()),
  }),
  observations: z.object({
    measuredFacts: z.array(z.string()),
    visualAudioObservations: z.array(z.string()),
    interpretations: z.array(z.string()),
  }),
  adaptationGuidance: z.object({
    hook: z.string(),
    structure: z.string(),
    editingStyle: z.string(),
    guardrails: z.array(z.string()),
  }),
});

export type ReferenceRecipe = z.infer<typeof referenceRecipeSchema>;

export interface AdaptationSelection {
  hook: boolean;
  structure: boolean;
  editingStyle: boolean;
}

export const adaptationSelectionSchema = z
  .object({
    hook: z.boolean().default(true),
    structure: z.boolean().default(true),
    editingStyle: z.boolean().default(true),
  })
  .refine(
    (s) => s.hook || s.structure || s.editingStyle,
    "Select at least one aspect (Hook, Structure, or Editing style) to adapt.",
  );

export interface ReferenceJsonFile extends Omit<ReferenceAnalysis, "audio"> {
  id: string;
  sourceUrl: string | null;
  title?: string | null;
  uploader?: string | null;
  site?: string | null;
  importedAt?: string;
  video: string;
  audio?: ReferenceAudioProbe | null;
  discovery?: ReferenceDiscoveryMetadata | null;
}

const REFERENCE_PATH_RE = /^assets\/references\/([a-zA-Z0-9_-]{1,80})\/[^/:\\]+\.(mp4|webm|mov|m4v)$/i;

export function assertReferenceDir(pathOrDir: string): { id: string; dir: string } {
  const cleaned = pathOrDir.replaceAll("\\", "/").replace(/\/+$/, "");
  const fileMatch = REFERENCE_PATH_RE.exec(cleaned);
  if (fileMatch) return { id: fileMatch[1], dir: `assets/references/${fileMatch[1]}` };
  const dirMatch = /^assets\/references\/([a-zA-Z0-9_-]{1,80})$/.exec(cleaned);
  if (dirMatch) return { id: dirMatch[1], dir: cleaned };
  throw new StudioError("Pass a reference video path or folder under assets/references/<id>.", "bad_input");
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function describeAspect(width: number | null, height: number | null): string | null {
  if (!width || !height) return null;
  if (height > width) return `Vertical ${width}×${height} (${round2(width / height)}:1)`;
  if (width > height) return `Horizontal ${width}×${height} (${round2(width / height)}:1)`;
  return `Square ${width}×${height} (1:1)`;
}

function describeBandPlacement(box: number[]): string {
  const y = box[1] ?? 0;
  const h = box[3] ?? 0;
  const mid = y + h / 2;
  if (mid < 0.33) return "upper third";
  if (mid > 0.66) return "lower third";
  return "middle band";
}

function wordsInRange(transcript: Transcript | null, startSec: number, endSec: number): string | null {
  if (!transcript) return null;
  if (Array.isArray(transcript.words) && transcript.words.length > 0) {
    const picked = transcript.words
      .filter((w) => w.end >= startSec && w.start <= endSec)
      .map((w) => w.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();
    if (picked) return picked;
  }
  if (Array.isArray(transcript.segments) && transcript.segments.length > 0) {
    const picked = transcript.segments
      .filter((s) => s.end >= startSec && s.start <= endSec)
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();
    if (picked) return picked;
  }
  return null;
}

function detectHookFromSpeech(openingSpeech: string | null): {
  mechanism: ReferenceRecipe["hook"]["mechanism"];
  detail: string | null;
  confidence: ReferenceRecipe["hook"]["confidence"];
  expectation: string | null;
} {
  if (!openingSpeech) {
    return {
      mechanism: "unclear",
      detail: "No spoken opening transcribed yet; inspect opening frames and motion sheet to verify visual or text hook.",
      confidence: "unclear",
      expectation: null,
    };
  }
  const lower = openingSpeech.toLowerCase();
  if (/\?|\b(why|what if|ever wonder|did you know|guess what|secret|nobody tells you|wait until)\b/.test(lower)) {
    return {
      mechanism: "curiosity",
      detail: "Spoken opening poses a question or curiosity gap (hypothesis from transcript; confirm with opening visuals).",
      confidence: "hypothesis",
      expectation: "Sets up an unanswered question or mystery the viewer expects resolved later in the clip.",
    };
  }
  if (/\b(stop|don't|never|mistake|problem|struggling|hate|wrong|ruining)\b/.test(lower)) {
    return {
      mechanism: "problem",
      detail: "Spoken opening highlights a pain point or mistake (hypothesis from transcript; confirm with opening visuals).",
      confidence: "hypothesis",
      expectation: "Signals a problem and implies a fix or better approach follows.",
    };
  }
  if (/\b(how to|here's how|in \d+ seconds|i tried|watch me|let me show|tutorial|step)\b/.test(lower)) {
    return {
      mechanism: "demonstration",
      detail: "Spoken opening frames a direct demonstration or walkthrough (hypothesis from transcript).",
      confidence: "hypothesis",
      expectation: "Promises to show a concrete process or result step by step.",
    };
  }
  if (/\b(vs\.?|versus|before|after|instead of|difference between)\b/.test(lower)) {
    return {
      mechanism: "contrast",
      detail: "Spoken opening introduces a comparison or contrast (hypothesis from transcript).",
      confidence: "hypothesis",
      expectation: "Sets up a side-by-side comparison or transformation.",
    };
  }
  if (/\b(best|fastest|easiest|free|changed my|you need|guaranteed|will make)\b/.test(lower)) {
    return {
      mechanism: "promise",
      detail: "Spoken opening states a direct benefit or promise (hypothesis from transcript).",
      confidence: "hypothesis",
      expectation: "Promises a clear outcome if the viewer keeps watching.",
    };
  }
  return {
    mechanism: "unclear",
    detail: "Spoken opening was transcribed, but hook mechanism requires visual inspection of the opening frames.",
    confidence: "unclear",
    expectation: null,
  };
}

function detectCtaFromSpeech(closingSpeech: string | null): boolean | null {
  if (!closingSpeech) return null;
  return /\b(follow|subscribe|comment|link in bio|save this|share|try it|check out|download|sign up|dm me|let me know)\b/i.test(
    closingSpeech,
  );
}

/**
 * Build an evidence-grounded initial v3 recipe from reference.json measurements,
 * audio probe, and optional transcript. Never invents visual details that have not
 * been inspected yet.
 */
export function buildInitialReferenceRecipe(options: {
  dir: string;
  reference: ReferenceJsonFile;
  transcript: Transcript | null;
  transcriptPath: string | null;
  transcriptStatus: "available" | "no_speech" | "failed" | "unavailable";
  transcriptNote?: string | null;
}): ReferenceRecipe {
  const { dir, reference, transcript, transcriptPath, transcriptStatus, transcriptNote } = options;
  const duration = Math.max(0, Number(reference.duration) || 0);
  const shots = Array.isArray(reference.shots) ? reference.shots : [];
  const cuts = Array.isArray(reference.cuts) ? reference.cuts : [];
  const looks = Array.isArray(reference.looks) ? reference.looks : [];
  const events = Array.isArray(reference.events) ? reference.events : [];
  const bands = Array.isArray(reference.bands) ? reference.bands : [];
  const frames = Array.isArray(reference.frames) ? reference.frames : [];
  const motionSheets = (reference.motion?.sheets ?? []).map((s) =>
    s.path.startsWith(dir) ? s.path : `${dir}/${s.path}`,
  );
  const sheetPath = reference.sheet
    ? reference.sheet.startsWith(dir)
      ? reference.sheet
      : `${dir}/${reference.sheet}`
    : null;

  const audio = reference.audio ?? null;
  const audioEvidence: ReferenceRecipe["evidence"]["audio"] =
    audio === null
      ? "unavailable"
      : !audio.hasAudio || audio.isSilent
        ? "silent"
        : "available";

  const evidenceNotes: string[] = [];
  if (audioEvidence === "silent") {
    evidenceNotes.push(audio?.hasAudio ? "Audio track measured as near-silent." : "Video has no audio stream.");
  } else if (audioEvidence === "unavailable") {
    evidenceNotes.push("Audio track could not be probed.");
  }
  if (transcriptStatus === "no_speech") {
    evidenceNotes.push("Transcription completed with no detected speech.");
  } else if (transcriptStatus === "failed") {
    evidenceNotes.push(transcriptNote || "Automatic transcription failed; transcript evidence is unavailable.");
  } else if (transcriptStatus === "unavailable") {
    evidenceNotes.push(transcriptNote || "Transcript not yet generated; run agentcut_transcribe if speech is present.");
  }
  evidenceNotes.push(
    "Visual details (on-screen text, typography, framing, color, and graphic intent) are marked pending until frame/motion inspection.",
  );

  // Hook window: first shot (capped to 3.5s) or first 3s of the video.
  const firstShotEnd = shots[0]?.end ?? Math.min(3, duration);
  const hookEnd = round2(Math.min(duration, Math.max(Math.min(1.5, duration), Math.min(3.5, firstShotEnd))));
  const spokenOpening = wordsInRange(transcript, 0, hookEnd);
  const hookGuess = detectHookFromSpeech(spokenOpening);

  const closingStart = Math.max(0, round2(duration - Math.min(4, duration * 0.25)));
  const closingSpeech = wordsInRange(transcript, closingStart, duration);
  const hasCta = detectCtaFromSpeech(closingSpeech);

  // Shot length stats
  const shotDurations = shots.map((s) => Math.max(0, round2(s.end - s.start)));
  const minShot = shotDurations.length ? Math.min(...shotDurations) : null;
  const maxShot = shotDurations.length ? Math.max(...shotDurations) : null;
  const avgShot = shots.length
    ? round2(duration / shots.length)
    : round2(reference.averageShotSeconds || duration);
  const cutRatePerMinute = duration > 0 ? round2((cuts.filter((c) => c.kind !== "flash").length / duration) * 60) : null;

  // Build timestamped narrative beats grounded in measured shots & transcript excerpts.
  const beats: ReferenceRecipe["structure"]["beats"] = [];
  if (shots.length > 0) {
    // Group into up to 8 readable narrative beats without inventing unseen plot details.
    const maxBeats = Math.min(shots.length, 8);
    const groupSize = Math.ceil(shots.length / maxBeats);
    for (let i = 0; i < shots.length; i += groupSize) {
      const slice = shots.slice(i, i + groupSize);
      const first = slice[0];
      const last = slice[slice.length - 1];
      const isFirst = i === 0;
      const isLast = i + groupSize >= shots.length;
      const beatIndex = beats.length;
      const speech = wordsInRange(transcript, first.start, last.end);
      const nextCut = cuts.find((c) => Math.abs(c.frame - last.endFrameExclusive) <= 2);

      let role: ReferenceRecipe["structure"]["beats"][number]["role"] = "progression";
      if (isFirst) role = "opening";
      else if (isLast && hasCta === true) role = "cta";
      else if (isLast && duration > 4) role = "payoff";
      else if (beatIndex === 1) role = "setup";

      const purpose =
        role === "opening"
          ? "Opening hook window (first shot/segment)."
          : role === "setup"
            ? "Early setup segment following the opening."
            : role === "cta"
              ? "Closing segment with spoken call-to-action cue."
              : role === "payoff"
                ? "Closing segment / potential reveal or payoff window (confirm visually)."
                : `Middle progression segment (${slice.length} measured shot${slice.length === 1 ? "" : "s"}).`;

      const shownOrCommunicated = speech
        ? `Spoken: "${speech.slice(0, 180)}${speech.length > 180 ? "…" : ""}" (Looks: ${[...new Set(slice.map((s) => s.look))].join(", ")}; visual content pending frame inspection).`
        : `${slice.length} measured shot${slice.length === 1 ? "" : "s"} (${[...new Set(slice.map((s) => s.look))].join(", ")}); no transcribed speech in this window; inspect frames to describe visuals.`;

      beats.push({
        id: `b${beatIndex + 1}`,
        role,
        start: round2(first.start),
        end: round2(last.end),
        startFrame: first.startFrame,
        endFrame: last.endFrameExclusive,
        purpose,
        shownOrCommunicated,
        transitionToNext: isLast ? null : nextCut ? nextCut.kind : "cut",
        evidence: speech ? "mixed" : "measured",
      });
    }
  } else if (duration > 0) {
    beats.push({
      id: "b1",
      role: "opening",
      start: 0,
      end: round2(duration),
      startFrame: 0,
      endFrame: reference.timing?.frameCount ?? null,
      purpose: "Single measured segment covering the full duration.",
      shownOrCommunicated: spokenOpening
        ? `Spoken: "${spokenOpening.slice(0, 180)}" (visual content pending frame inspection).`
        : "No shot cuts detected and no speech transcribed; inspect frames to describe content.",
      transitionToNext: null,
      evidence: spokenOpening ? "mixed" : "measured",
    });
  }

  const payoffBeat = beats.find((b) => b.role === "payoff") ?? null;

  // Caption band measurements
  const bandRegions = bands.map((b) => b.box);
  const switchCount = bands.reduce((sum, b) => sum + (Array.isArray(b.frames) ? b.frames.length : 0), 0);
  const captionPlacement = bandRegions.length
    ? [...new Set(bandRegions.map(describeBandPlacement))].join(", ")
    : null;

  const transitions = cuts
    .filter((c) => c.kind !== "cut")
    .slice(0, 24)
    .map((c) => ({
      frame: c.frame,
      time: round2(c.time),
      kind: c.kind,
      description: null as string | null,
    }));

  const pacingSummary =
    shots.length <= 1
      ? `Continuous single-shot structure (${round2(duration)}s).`
      : avgShot <= 1.8
        ? `Fast-paced edit: ${shots.length} shots across ${round2(duration)}s (avg ${avgShot}s/shot).`
        : avgShot <= 3.5
          ? `Moderate-to-brisk pacing: ${shots.length} shots across ${round2(duration)}s (avg ${avgShot}s/shot).`
          : `Measured, longer-hold pacing: ${shots.length} shots across ${round2(duration)}s (avg ${avgShot}s/shot).`;

  const measuredFacts: string[] = [
    `Duration: ${round2(duration)}s${reference.width && reference.height ? ` (${reference.width}×${reference.height})` : ""}${reference.timing?.frameRate ? ` at ${reference.timing.frameRate} fps` : ""}.`,
    `Measured ${shots.length} shot${shots.length === 1 ? "" : "s"}, ${cuts.length} cut/transition event${cuts.length === 1 ? "" : "s"}, and ${looks.length} recurring visual look group${looks.length === 1 ? "" : "s"}.`,
    `Average shot length: ${avgShot}s${minShot !== null && maxShot !== null ? ` (range ${minShot}s–${maxShot}s)` : ""}.`,
    `Detected ${events.length} in-shot visual event${events.length === 1 ? "" : "s"} and ${bands.length} recurring change band${bands.length === 1 ? "" : "s"} (${switchCount} change frames).`,
    audioEvidence === "available"
      ? `Audio stream present (${audio?.codec ?? "audio"}${audio?.channels ? `, ${audio.channels} ch` : ""}${audio?.meanVolumeDb !== null && audio?.meanVolumeDb !== undefined ? `, mean ${audio.meanVolumeDb} dB` : ""}).`
      : audioEvidence === "silent"
        ? "Audio track is absent or silent."
        : "Audio stream status unavailable.",
  ];

  const visualAudioObservations: string[] = [];
  if (spokenOpening) {
    visualAudioObservations.push(`Transcribed opening (${0}s–${hookEnd}s): "${spokenOpening.slice(0, 200)}${spokenOpening.length > 200 ? "…" : ""}"`);
  }
  if (captionPlacement) {
    visualAudioObservations.push(`Recurring change band detected in ${captionPlacement} (${switchCount} frame switches; confirm visually whether these are captions or counters).`);
  }
  if (visualAudioObservations.length === 0) {
    visualAudioObservations.push("Frame and motion-sheet visual inspection has not been run by the agent yet.");
  }

  const interpretations: string[] = [
    `Pacing hypothesis: ${pacingSummary} Performance causes cannot be determined from edit metrics alone.`,
  ];
  if (hookGuess.detail) interpretations.push(`Hook note: ${hookGuess.detail}`);

  const unmeasured: string[] = [
    "On-screen typography, exact caption styling, color palette, and graphic animation curves require visual inspection of frames/motion sheets.",
  ];
  if (audioEvidence !== "available") unmeasured.push("Music and sound effect cues are unavailable or silent.");
  else unmeasured.push("Music vs. SFX distinction requires listening/audio analysis.");
  if (transcriptStatus !== "available") unmeasured.push("Spoken script and word-to-cut triggers are unavailable without a transcript.");

  const summary = `${describeAspect(reference.width, reference.height) ?? "Reference video"} · ${round2(duration)}s, ${shots.length} measured shots (${avgShot}s avg)${spokenOpening ? `, spoken opening transcribed` : ""}.`;

  const discovery = reference.discovery ?? null;

  return referenceRecipeSchema.parse({
    version: RECIPE_SCHEMA_VERSION,
    summary,
    source: {
      url: reference.sourceUrl ?? null,
      platform: discovery?.platform ?? reference.site ?? null,
      videoId: discovery?.videoId ?? null,
      creatorHandle: discovery?.creatorHandle ?? (typeof reference.uploader === "string" ? reference.uploader : null),
      creatorDisplayName: discovery?.creatorDisplayName ?? null,
      title: typeof reference.title === "string" ? reference.title : null,
      importedAt: reference.importedAt ?? null,
      ...(discovery
        ? {
            discovery: {
              provider: discovery.provider,
              query: discovery.query,
              views: discovery.views ?? null,
              likes: discovery.likes ?? null,
              comments: discovery.comments ?? null,
              shares: discovery.shares ?? null,
              currentFollowers: discovery.currentFollowers ?? null,
              postedAt: discovery.postedAt ?? null,
              discoveredAt: discovery.discoveredAt,
            },
          }
        : {}),
    },
    artifacts: {
      video: reference.video,
      reference: `${dir}/reference.json`,
      recipe: `${dir}/recipe.json`,
      sheet: sheetPath,
      framesCount: frames.length,
      motionSheets,
      transcript: transcriptPath,
    },
    evidence: {
      frames: frames.length > 0 ? "available" : "unavailable",
      motion: motionSheets.length > 0 ? "available" : "unavailable",
      audio: audioEvidence,
      transcript: transcriptStatus,
      visualInspection: "measured_only",
      notes: evidenceNotes,
    },
    hook: {
      range: [0, hookEnd],
      spokenOpening,
      onScreenText: null,
      openingVisual: null,
      openingAudio:
        audioEvidence === "available"
          ? "Audio track present at opening (inspect audio/transcript for speech vs. music cues)."
          : audioEvidence === "silent"
            ? "Silent / no audio track."
            : null,
      mechanism: hookGuess.mechanism,
      mechanismDetail: hookGuess.detail,
      confidence: hookGuess.confidence,
      expectation: hookGuess.expectation,
      payoffRange: payoffBeat ? [payoffBeat.start, payoffBeat.end] : null,
      evidenceBasis: [
        "measured opening shot timing",
        ...(spokenOpening ? ["transcribed opening speech"] : []),
        ...(audioEvidence === "available" ? ["probed audio track"] : []),
      ],
    },
    structure: {
      pattern: "unclear",
      patternDetail: "Narrative pattern is confirmed after inspecting frames and full transcript.",
      confidence: "unclear",
      hasCta,
      pacingNotes: pacingSummary,
      hypotheses: [
        "Shot cadence and beat durations are observed timing patterns, not proven causes of engagement.",
      ],
      beats,
    },
    editingStyle: {
      framingAndComposition: describeAspect(reference.width, reference.height),
      shotLengths: {
        count: shots.length,
        durationSeconds: round2(duration),
        averageSeconds: avgShot,
        minSeconds: minShot,
        maxSeconds: maxShot,
        cutRatePerMinute,
        rhythmSummary: pacingSummary,
      },
      captions: {
        detected: bands.length > 0 ? true : null,
        bandRegions,
        switchCount,
        placement: captionPlacement,
        typography: null,
        notes: bands.length > 0 ? "Measured recurring change band; confirm caption styling visually." : "No recurring caption band detected automatically; confirm visually.",
      },
      layouts: looks.map((look) => ({
        id: look.id,
        shots: look.shots,
        description: null,
        trigger: null,
      })),
      transitions,
      motionGraphics: {
        eventCount: events.length,
        summary: events.length > 0 ? `${events.length} in-shot graphic/motion events measured in reference.json.` : null,
      },
      color: null,
      musicAndSfx:
        audioEvidence === "silent"
          ? "Reference has no audible sound track."
          : audioEvidence === "available"
            ? "Audio present; inspect audio and waveform/transcript to separate speech, music, and SFX."
            : null,
      audioCaptionsCutsSync:
        transcriptStatus === "available" && bands.length > 0
          ? "Transcript and change-band switch frames are both available to align captions and cuts."
          : null,
      unmeasured,
    },
    observations: {
      measuredFacts,
      visualAudioObservations,
      interpretations,
    },
    adaptationGuidance: {
      hook: "Adapt the underlying hook mechanism to the user's actual subject with original wording grounded in their facts; never copy distinctive phrasing or invent claims.",
      structure: "Follow the beat sequence and relative pacing, scaled to the user's target duration and real footage.",
      editingStyle: "Recreate layouts, cut rhythm, caption style, transitions, and color feel using the user's footage, brand, and Agentcut components/scenes.",
      guardrails: [
        "Do not invent product capabilities, results, statistics, testimonials, or claims.",
        "Do not copy distinctive wording from the reference by default.",
        "Do not reuse the reference's people, footage, branding, or music as output assets unless explicitly authorized in a separate clone workflow.",
      ],
    },
  });
}

export function readReferenceJson(paths: WorkspacePaths, slug: string, pathOrDir: string): { id: string; dir: string; reference: ReferenceJsonFile } {
  const { id, dir } = assertReferenceDir(pathOrDir);
  const full = safeJoin(projectDir(paths, slug), `${dir}/reference.json`);
  if (!existsSync(full)) {
    throw new StudioError(`No reference.json found at ${dir}/reference.json. Import the reference first.`, "not_found");
  }
  const reference = JSON.parse(readFileSync(full, "utf8")) as ReferenceJsonFile;
  return { id, dir, reference };
}

export function readReferenceRecipe(paths: WorkspacePaths, slug: string, pathOrDir: string): ReferenceRecipe | null {
  const { dir } = assertReferenceDir(pathOrDir);
  const full = safeJoin(projectDir(paths, slug), `${dir}/recipe.json`);
  if (!existsSync(full)) return null;
  const parsed = JSON.parse(readFileSync(full, "utf8"));
  const checked = referenceRecipeSchema.safeParse(parsed);
  return checked.success ? checked.data : null;
}

export function writeReferenceRecipe(paths: WorkspacePaths, slug: string, pathOrDir: string, recipe: unknown): ReferenceRecipe {
  const { dir } = assertReferenceDir(pathOrDir);
  const validated = referenceRecipeSchema.parse(recipe);
  const full = safeJoin(projectDir(paths, slug), `${dir}/recipe.json`);
  mkdirSync(dirname(full), { recursive: true });
  atomicWrite(full, `${JSON.stringify(validated, null, 2)}\n`);
  return validated;
}

export function writeReferenceTranscript(paths: WorkspacePaths, slug: string, dir: string, transcript: Transcript): string {
  const rel = `${dir}/transcript.json`;
  const full = safeJoin(projectDir(paths, slug), rel);
  mkdirSync(dirname(full), { recursive: true });
  atomicWrite(full, `${JSON.stringify(transcript, null, 2)}\n`);
  return rel;
}

export function readReferenceTranscript(paths: WorkspacePaths, slug: string, dir: string): { path: string; transcript: Transcript } | null {
  const rel = `${dir}/transcript.json`;
  const full = safeJoin(projectDir(paths, slug), rel);
  if (!existsSync(full)) return null;
  try {
    return { path: rel, transcript: JSON.parse(readFileSync(full, "utf8")) as Transcript };
  } catch {
    return null;
  }
}

/**
 * Build the chat prompt for Style Spy "Make my version" with explicit aspect selection
 * (hook, structure, editingStyle) and strict adaptation guardrails.
 */
export function buildMakeMyVersionPrompt(options: {
  referencePath: string;
  recipePath: string;
  selection: AdaptationSelection;
  blank: boolean;
  topic?: string;
  notes?: string;
  attribution?: { url?: string | null; creatorHandle?: string | null };
}): string {
  const selection = adaptationSelectionSchema.parse(options.selection);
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
