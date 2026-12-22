"use client";

import { ChoiceSelect } from "@/components/ui/choice-select";
import { useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Film,
  Layers,
  Loader2,
  Sparkles,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SpeechTextarea } from "@/components/studio/SpeakButton";
import {
  formatCompactCount,
  formatDurationSeconds,
  type AdaptationSelection,
  type ReferenceRecipeSummary,
  type ViralVideoItem,
} from "@/lib/studio/style-spy";

export interface MakeMyVersionJob {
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

const BROWSERS: Record<string, string> = {
  chrome: "Chrome",
  brave: "Brave",
  edge: "Edge",
  firefox: "Firefox",
  safari: "Safari",
};

function jobStageText(job: MakeMyVersionJob) {
  if (job.stage === "setup") return job.detail ?? "Getting ready…";
  if (job.stage === "downloading") return `Downloading reference… ${Math.round((job.progress ?? 0) * 100)}%`;
  if (job.stage === "frames") return "Measuring cuts, shots, and audio…";
  return "";
}

function formatSec(sec: number) {
  return `${Math.round(sec * 10) / 10}s`;
}

export function MakeMyVersionPanel({
  video,
  job,
  analyzing,
  analysisError,
  recipe,
  recipePath,
  browsers,
  blank,
  disabled,
  running,
  submitting,
  onBack,
  onCancelImport,
  onRetryImport,
  onRetryAnalyze,
  onConfirm,
}: {
  video: ViralVideoItem;
  job: MakeMyVersionJob | null;
  analyzing: boolean;
  analysisError: string;
  recipe: ReferenceRecipeSummary | null;
  recipePath: string | null;
  browsers: string[];
  blank: boolean;
  disabled: boolean;
  running: boolean;
  submitting: boolean;
  onBack(): void;
  onCancelImport(): void;
  onRetryImport(browser?: string): void;
  onRetryAnalyze(): void;
  onConfirm(options: {
    selection: AdaptationSelection;
    topic: string;
    notes: string;
  }): Promise<void>;
}) {
  const [selection, setSelection] = useState<AdaptationSelection>({
    hook: true,
    structure: true,
    editingStyle: true,
  });
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [dictatingTopic, setDictatingTopic] = useState(false);
  const [dictatingNotes, setDictatingNotes] = useState(false);
  const [browser, setBrowser] = useState("");

  const browserChoices = browsers.length ? browsers : Object.keys(BROWSERS);
  const chosenBrowser = browserChoices.includes(browser) ? browser : browserChoices[0];
  const importing = job !== null && job.stage !== "ready" && job.stage !== "failed";
  const canRetryWithLogin =
    job?.stage === "failed" &&
    job.url !== null &&
    (job.error?.code === "login_required" || job.error?.code === "cookies");
  const anySelected = selection.hook || selection.structure || selection.editingStyle;
  const needsTopic = blank && !topic.trim();
  const ready = job?.stage === "ready" && Boolean(job.path) && !analyzing && Boolean(recipePath) && recipe?.evidence.visualInspection === "agent_inspected";

  return (
    <ScrollArea className="flex min-h-0 flex-col flex-1" viewportClassName="min-h-0 overscroll-contain [&>div]:!block">
      <div className="flex flex-col gap-3 pr-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
            <ArrowLeft className="size-4" />
            Back to results
          </Button>
          <Button type="button" variant="outline" size="sm" asChild>
            <a href={video.url} target="_blank" rel="noopener noreferrer">
              Open on TikTok
              <ExternalLink className="size-3.5" />
            </a>
          </Button>
        </div>

        {/* Selected video header */}
        <div className="flex items-start justify-between gap-3 rounded-lg border bg-muted/25 p-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-foreground">
                {video.authorHandle ? `@${video.authorHandle}` : "TikTok video"}
              </span>
              {video.views !== null ? <span className="text-muted-foreground">{formatCompactCount(video.views)} views</span> : null}
              {video.currentFollowers !== null ? (
                <span className="text-muted-foreground">{formatCompactCount(video.currentFollowers)} current followers</span>
              ) : null}
              {video.durationSeconds !== null ? (
                <Badge variant="secondary">{formatDurationSeconds(video.durationSeconds)}</Badge>
              ) : null}
            </div>
            {video.caption ? (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{video.caption}</p>
            ) : null}
          </div>
        </div>

        {/* Import progress */}
        {importing && job && (
          <div role="status" className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                <Loader2 className="size-3.5 animate-spin text-brand" />
                {jobStageText(job)}
              </span>
              <Button variant="link" size="xs" type="button" className="h-auto p-0 font-normal text-muted-foreground no-underline hover:text-foreground" onClick={onCancelImport}>
                Cancel
              </Button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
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

        {/* Import failure / cancel */}
        {job?.stage === "failed" && (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
            <p className="text-destructive">
              {job.error?.code === "cancelled"
                ? "Import was cancelled. Your search results are still here."
                : job.error?.message || "Could not import this TikTok video."}
            </p>
            {canRetryWithLogin ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Sign in to TikTok in your browser, check that you can watch the video there, then retry. Agentcut uses that login once for this video only and never saves it.
                </p>
                <div className="flex flex-wrap gap-2">
                  <ChoiceSelect
                    aria-label="Browser to use"
                    className="rounded-md border bg-background px-2 py-1 text-sm"
                    value={chosenBrowser}
                    onValueChange={(value) => setBrowser(value)}
                  >
                    {browserChoices.map((b) => (
                      <option key={b} value={b}>
                        {BROWSERS[b] ?? b}
                      </option>
                    ))}
                  </ChoiceSelect>
                  <Button type="button" size="sm" disabled={disabled} onClick={() => onRetryImport(chosenBrowser)}>
                    Retry with my browser login
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onRetryImport()}>
                  Try import again
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                  Pick another video
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Analysis progress */}
        {job?.stage === "ready" && analyzing && (
          <div role="status" className="flex items-center gap-2 rounded-lg border p-3 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-brand" />
            <span>Your agent is inspecting the reference’s hook, story, and editing style. This uses your configured agent and may take a few minutes.</span>
          </div>
        )}

        {/* Analysis error */}
        {job?.stage === "ready" && !analyzing && analysisError && (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 p-3 text-xs">
            <p className="text-destructive">{analysisError}</p>
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={onRetryAnalyze}>
              Retry analysis
            </Button>
          </div>
        )}

        {/* Breakdown & Adaptation selection */}
        {ready && recipe && (
          <div className="flex flex-col gap-3">
            {/* Evidence summary badges */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-medium text-muted-foreground">Evidence:</span>
              <Badge variant="outline">
                Frames: {recipe.artifacts.framesCount}
              </Badge>
              <Badge variant="outline">
                Audio: {recipe.evidence.audio === "available" ? "Detected" : recipe.evidence.audio === "silent" ? "Silent / none" : "Unavailable"}
              </Badge>
              <Badge variant="outline">
                Transcript: {recipe.evidence.transcript === "available" ? "Available" : recipe.evidence.transcript === "no_speech" ? "No speech" : "Pending / unavailable"}
              </Badge>
              {recipe.evidence.visualInspection === "measured_only" && (
                <span className="text-muted-foreground">
                  · Your agent will visually inspect frames &amp; motion sheets before editing.
                </span>
              )}
            </div>

            {/* Three compact selectable breakdown cards */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
              <AspectCard
                checked={selection.hook}
                onToggle={(checked) => setSelection((s) => ({ ...s, hook: checked }))}
                icon={<Zap className="size-3.5 text-brand" />}
                title="Hook"
                badge={`${formatSec(recipe.hook.range[0])}–${formatSec(recipe.hook.range[1])}`}
                summary={
                  recipe.hook.mechanism !== "unclear"
                    ? `Mechanism: ${recipe.hook.mechanism} (${recipe.hook.confidence})`
                    : "No clear hook mechanism identified"
                }
                details={[
                  recipe.hook.spokenOpening ? `Spoken: "${recipe.hook.spokenOpening.slice(0, 110)}${recipe.hook.spokenOpening.length > 110 ? "…" : ""}"` : "No spoken opening transcribed.",
                  recipe.hook.openingAudio ? recipe.hook.openingAudio : null,
                ]}
              />

              <AspectCard
                checked={selection.structure}
                onToggle={(checked) => setSelection((s) => ({ ...s, structure: checked }))}
                icon={<Layers className="size-3.5 text-brand" />}
                title="Narrative structure"
                badge={`${recipe.structure.beats.length} beat${recipe.structure.beats.length === 1 ? "" : "s"}`}
                summary={recipe.structure.pacingNotes}
                details={recipe.structure.beats.slice(0, 4).map(
                  (beat) => `${formatSec(beat.start)}–${formatSec(beat.end)} · ${beat.role}`,
                )}
              />

              <AspectCard
                checked={selection.editingStyle}
                onToggle={(checked) => setSelection((s) => ({ ...s, editingStyle: checked }))}
                icon={<Film className="size-3.5 text-brand" />}
                title="Editing style"
                badge={`${recipe.editingStyle.shotLengths.count} shot${recipe.editingStyle.shotLengths.count === 1 ? "" : "s"}`}
                summary={`Avg ${recipe.editingStyle.shotLengths.averageSeconds}s/shot · ${recipe.editingStyle.layouts.length} layout group${recipe.editingStyle.layouts.length === 1 ? "" : "s"}`}
                details={[
                  recipe.editingStyle.framingAndComposition,
                  recipe.editingStyle.captions.detected
                    ? `Change band in ${recipe.editingStyle.captions.placement ?? "frame"} (${recipe.editingStyle.captions.switchCount} switches)`
                    : "Captions checked during visual inspection",
                  recipe.editingStyle.motionGraphics.eventCount > 0
                    ? `${recipe.editingStyle.motionGraphics.eventCount} in-shot graphic events`
                    : null,
                ]}
              />
            </div>

            {recipe.evidence.notes.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border bg-muted/20 px-2.5 py-2 text-[11px] text-muted-foreground">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <p>{recipe.evidence.notes[0]}</p>
              </div>
            )}

            {blank && (
              <div className="flex flex-col gap-1.5">
                <SpeechTextarea
                  disabled={disabled || submitting}
                  onDictatingChange={setDictatingTopic}
                  aria-label="What's your video about?"
                  placeholder="What's your video about? e.g. a 30-second launch video for my app, for indie founders"
                  rows={2}
                  className="min-h-0 resize-none text-sm"
                  value={topic}
                  onValueChange={setTopic}
                />
                <p className="text-xs text-muted-foreground">
                  Your project is empty, so your agent will write an original script from your facts, adapt the chosen aspects, and place clear placeholders where your footage goes.
                </p>
              </div>
            )}

            <SpeechTextarea
              disabled={disabled || submitting}
              onDictatingChange={setDictatingNotes}
              speechPriority="overlay"
              aria-label="Anything to keep or change"
              placeholder="Anything to keep, skip, or adapt for your brand? (optional)"
              rows={2}
              className="min-h-0 resize-none text-sm"
              value={notes}
              onValueChange={setNotes}
            />

            <p className="text-[11px] text-muted-foreground">
              Adapts structure and style to your own footage and facts — never copies original people, footage, branding, or claims.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {!anySelected ? (
                <span className="text-xs text-destructive">Select at least one aspect to apply.</span>
              ) : (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <CheckCircle2 className="size-3.5 text-emerald-500" />
                  Applying {[
                    selection.hook ? "Hook" : null,
                    selection.structure ? "Structure" : null,
                    selection.editingStyle ? "Editing style" : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              )}
              <Button
                type="button"
                disabled={disabled || running || submitting || !anySelected || needsTopic || dictatingTopic || dictatingNotes}
                onClick={() => void onConfirm({ selection, topic, notes })}
              >
                {submitting ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                Make my version
              </Button>
            </div>
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

function AspectCard({
  checked,
  onToggle,
  icon,
  title,
  badge,
  summary,
  details,
}: {
  checked: boolean;
  onToggle(checked: boolean): void;
  icon: React.ReactNode;
  title: string;
  badge: string;
  summary: string;
  details: Array<string | null | undefined>;
}) {
  return (
    <Label
      className={`leading-normal select-auto font-normal items-stretch flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 transition-colors ${
        checked ? "border-brand/60 bg-brand/5" : "border-border bg-background opacity-75"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Checkbox
            checked={checked}
            onCheckedChange={(checked) => onToggle(checked === true)}
            className="size-3.5 data-[state=checked]:border-brand data-[state=checked]:bg-brand data-[state=checked]:text-white dark:data-[state=checked]:bg-brand"
          />
          <span className="flex items-center gap-1 text-xs font-semibold text-foreground">
            {icon}
            {title}
          </span>
        </div>
        <Badge variant="secondary" className="text-[10px]">
          {badge}
        </Badge>
      </div>
      <p className="text-xs font-medium text-foreground/90">{summary}</p>
      <ul className="space-y-0.5 text-[11px] text-muted-foreground">
        {details.filter(Boolean).map((line, index) => (
          <li key={index} className="line-clamp-2">
            {line}
          </li>
        ))}
      </ul>
    </Label>
  );
}
