"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Eye, Heart, MessageCircle, Share2, Sparkles, Users, VideoOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  formatCompactCount,
  formatDurationSeconds,
  formatPostedDate,
  tiktokEmbedUrl,
  type ViralVideoItem,
} from "@/lib/studio/style-spy";

export function ViralPreview({
  video,
  disabled,
  running,
  onBack,
  onMakeMyVersion,
}: {
  video: ViralVideoItem;
  disabled: boolean;
  running: boolean;
  onBack(): void;
  onMakeMyVersion(video: ViralVideoItem): void;
}) {
  const embedSrc = tiktokEmbedUrl(video.embedId);
  const playerRef = useRef<HTMLIFrameElement>(null);
  const [playerState, setPlayerState] = useState<"loading" | "ready" | "fallback">(
    embedSrc ? "loading" : "fallback",
  );
  const [thumbFailed, setThumbFailed] = useState(false);

  // Listen for TikTok's official embed player postMessage signals and provide an honest fallback if blocked/unavailable.
  useEffect(() => {
    if (!embedSrc) return;
    let settled = false;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "https://www.tiktok.com" || event.source !== playerRef.current?.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object" || data["x-tiktok-player"] !== true) return;
      if (data.type === "onPlayerReady" || data.type === "onStateChange") {
        settled = true;
        setPlayerState("ready");
      } else if (data.type === "onError") {
        settled = true;
        setPlayerState("fallback");
      }
    };
    window.addEventListener("message", onMessage);
    const timer = window.setTimeout(() => {
      if (!settled) setPlayerState((current) => (current === "loading" ? "fallback" : current));
    }, 8_000);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
  }, [embedSrc]);

  const duration = formatDurationSeconds(video.durationSeconds);
  const posted = formatPostedDate(video.postedAt);

  return (
    <ScrollArea className="flex min-h-0 flex-col flex-1" viewportClassName="min-h-0 overscroll-contain [&>div]:!block">
      <div className="flex flex-col gap-3 pr-3">
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
            <ArrowLeft className="size-4" />
            Back to results
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" asChild>
              <a href={video.url} target="_blank" rel="noopener noreferrer">
                Open on TikTok
                <ExternalLink className="size-3.5" />
              </a>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled || running}
              onClick={() => onMakeMyVersion(video)}
            >
              <Sparkles className="size-3.5" />
              Make my version
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
          <div className="relative mx-auto w-full max-w-[320px] overflow-hidden rounded-xl border bg-black aspect-[9/16]">
            {embedSrc && playerState !== "fallback" ? (
              <>
                <iframe
                  ref={playerRef}
                  key={video.id}
                  src={embedSrc}
                  title={`TikTok preview by ${video.authorHandle ? `@${video.authorHandle}` : "creator"}`}
                  className="h-full w-full border-0"
                  allow="encrypted-media; fullscreen"
                  referrerPolicy="strict-origin-when-cross-origin"
                  onError={() => setPlayerState("fallback")}
                />
                {playerState === "loading" && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-xs text-zinc-300">
                    <span>Loading TikTok preview…</span>
                  </div>
                )}
              </>
            ) : (
              <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center">
                {video.thumbnailUrl && !thumbFailed ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={video.thumbnailUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover opacity-30"
                    onError={() => setThumbFailed(true)}
                  />
                ) : null}
                <div className="relative z-10 flex flex-col items-center gap-2 rounded-lg bg-black/80 p-4 text-zinc-100">
                  <VideoOff className="size-6 text-zinc-400" />
                  <p className="text-xs font-medium">In-app preview unavailable</p>
                  <p className="text-[11px] text-zinc-400">
                    TikTok embeds can be blocked by browser privacy settings or unavailable for restricted, private, or removed videos.
                  </p>
                  <Button type="button" variant="secondary" size="sm" asChild className="mt-1">
                    <a href={video.url} target="_blank" rel="noopener noreferrer">
                      Open on TikTok
                      <ExternalLink className="size-3.5" />
                    </a>
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">
                {video.authorHandle ? `@${video.authorHandle}` : "Unknown creator"}
              </span>
              {video.authorDisplayName && video.authorDisplayName !== video.authorHandle ? (
                <span className="text-xs text-muted-foreground">{video.authorDisplayName}</span>
              ) : null}
              {duration ? <Badge variant="secondary">{duration}</Badge> : null}
              {posted ? <span className="text-xs text-muted-foreground">Posted {posted}</span> : null}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatTile icon={<Eye className="size-3.5" />} label="Views" value={formatCompactCount(video.views)} />
              <StatTile icon={<Heart className="size-3.5" />} label="Likes" value={formatCompactCount(video.likes)} />
              <StatTile
                icon={<Users className="size-3.5" />}
                label="Current followers"
                value={video.currentFollowers !== null ? formatCompactCount(video.currentFollowers) : "Unavailable"}
              />
              {video.comments !== null ? (
                <StatTile icon={<MessageCircle className="size-3.5" />} label="Comments" value={formatCompactCount(video.comments)} />
              ) : null}
              {video.shares !== null ? (
                <StatTile icon={<Share2 className="size-3.5" />} label="Shares" value={formatCompactCount(video.shares)} />
              ) : null}
            </div>

            <p className="text-[11px] text-muted-foreground">
              Follower count reflects the creator&apos;s current audience, not their follower count when this video was posted.
            </p>

            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="mb-1 text-[11px] font-medium text-muted-foreground">Caption</p>
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                {video.caption || "No caption provided."}
              </p>
            </div>

            <div className="mt-auto flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
              <p className="text-xs text-muted-foreground">
                Click <strong>Make my version</strong> to import this video into your project, analyze its hook, narrative structure, and editing style, and choose which aspects to adapt to your own material.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  disabled={disabled || running}
                  onClick={() => onMakeMyVersion(video)}
                >
                  <Sparkles className="size-4" />
                  Make my version
                </Button>
                {playerState === "ready" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPlayerState("fallback")}
                  >
                    Player not loading?
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </ScrollArea>
  );
}

function StatTile({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border bg-background p-2">
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-0.5 text-sm font-semibold">{value}</div>
    </div>
  );
}
