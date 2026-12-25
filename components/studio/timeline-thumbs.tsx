"use client";

// Film strips inside timeline clips: what each clip actually looks like.
// - Scene clips (scenes/*.tsx and library components): a few stills of that clip alone, drawn by
//   the project's own composition, captured once instead of kept mounted.
// - Video clips: frames grabbed from the file (lib/studio/video-frames.ts).
// - Image clips: the image, tiled.
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { sceneStill, type StillPriority } from "@/lib/studio/scene-stills";
import { buildInputProps, variantSize } from "@/lib/studio/composition-props";
import { studioFileUrl } from "@/lib/studio/bundle";
import { cachedVideoFrame, videoFrame } from "@/lib/studio/video-frames";
import type {
  ImageClip,
  LoadedModule,
  StudioClip,
  StudioCompositionProps,
  StudioLayers,
  StudioProject,
  StudioTrack,
  VideoClip,
} from "@/lib/studio/types";

export interface TimelineThumbSource {
  loaded: LoadedModule | null;
  project: StudioProject;
  variant: string;
  slug: string;
  /** Where project files are served from; defaults to the local helper (the website's demo overrides it). */
  assetBase?: string;
  /** Fast-seeking copies of footage, project path → URL: same pictures, far quicker to grab frames from. */
  proxies?: Record<string, string>;
  /** False until the helper has said which copies exist. */
  proxiesChecked?: boolean;
}

/** URL of a project file for the film strips and waveforms. */
export function thumbFileUrl(
  source: TimelineThumbSource | null,
  slug: string,
  path: string,
) {
  return source?.assetBase
    ? `${source.assetBase}/${path}`
    : studioFileUrl(slug, path);
}

/** What the film strips need from the studio: provided around <StudioTimeline>. */
export const TimelineThumbs = createContext<TimelineThumbSource | null>(null);

// Keep captures few; the resulting tiles are inexpensive static images.
const MAX_SCENE_TILES = 4;
const MAX_VIDEO_TILES = 14;
const MAX_IMAGE_TILES = 10;
// Video frames are cached per quarter second, so zooming reuses them.
const FRAME_STEP = 0.25;

function tiles(width: number, tileWidth: number, max: number) {
  return Math.max(1, Math.min(max, Math.round(width / Math.max(1, tileWidth))));
}

function SceneTile({
  loaded,
  inputProps,
  frame,
  priority,
}: {
  loaded: LoadedModule;
  inputProps: StudioCompositionProps;
  frame: number;
  priority: StillPriority;
}) {
  const [still, setStill] = useState<{
    props: StudioCompositionProps;
    loaded: LoadedModule;
    frame: number;
    src: string;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void sceneStill(loaded, inputProps, frame, controller.signal, undefined, priority).then(
      (src) => {
        if (src && !controller.signal.aborted)
          setStill({ props: inputProps, loaded, frame, src });
      },
    );
    return () => controller.abort();
  }, [loaded, inputProps, frame, priority]);
  const src =
    still?.props === inputProps &&
    still.loaded === loaded &&
    still.frame === frame
      ? still.src
      : null;
  return (
    <div
      className="h-full flex-1 border-r border-black/20 bg-cover bg-center last:border-r-0"
      style={src ? { backgroundImage: `url("${src}")` } : undefined}
    />
  );
}

function SceneStrip({
  source,
  track,
  clip,
  width,
  height,
}: {
  source: TimelineThumbSource & { loaded: LoadedModule };
  track: StudioTrack;
  clip: StudioClip;
  width: number;
  height: number;
}) {
  const { loaded, project, variant, slug } = source;
  const size = variantSize(project, variant);
  const aspect = size.width / size.height;
  const count = tiles(width, height * aspect, MAX_SCENE_TILES);
  // Only this clip, starting at 0 (a key so dragging the clip doesn't redraw the stills).
  const clipKey = JSON.stringify({ ...clip, from: 0 });
  const inputProps = useMemo(() => {
    const solo = JSON.parse(clipKey) as StudioClip;
    const layers = {
      version: 1,
      markers: [],
      tracks: [{ ...track, hidden: false, clips: [solo] }],
    } as StudioLayers;
    const props = buildInputProps(
      slug,
      { ...project, durationInFrames: Math.max(1, clip.duration) },
      layers,
      variant,
    );
    return source.assetBase ? { ...props, assetBase: source.assetBase } : props;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clipKey stands for the clip
  }, [clipKey, track.id, track.kind, project, variant, slug, source.assetBase]);
  return (
    <div
      className="pointer-events-none absolute inset-0 flex"
      style={{ background: project.background }}
    >
      {Array.from({ length: count }, (_, i) => (
        <SceneTile
          key={i}
          loaded={loaded}
          inputProps={inputProps}
          // Every clip gets its middle picture before any clip gets the rest of its strip.
          priority={i === Math.floor(count / 2) ? "first" : "rest"}
          frame={Math.max(
            0,
            Math.min(
              clip.duration - 1,
              Math.round(((i + 0.5) / count) * clip.duration),
            ),
          )}
        />
      ))}
    </div>
  );
}

function VideoStrip({
  slug,
  clip,
  fps,
  width,
  height,
}: {
  slug: string;
  clip: VideoClip;
  fps: number;
  width: number;
  height: number;
}) {
  const source = useContext(TimelineThumbs);
  const fileUrl = thumbFileUrl(source, slug, clip.src);
  const url = source?.proxies?.[clip.src] ?? fileUrl;
  // Wait for that answer: decoding a long original first would hold up the quick copy behind it.
  const waiting = source?.proxiesChecked === false;
  const count = tiles(width, height * (16 / 9), MAX_VIDEO_TILES);
  const rate = clip.playbackRate ?? 1;
  const times = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const seconds =
          ((clip.trimStart ?? 0) + ((i + 0.5) / count) * clip.duration * rate) /
          fps;
        return Math.round(seconds / FRAME_STEP) * FRAME_STEP;
      }),
    [count, clip.trimStart, clip.duration, rate, fps],
  );
  const [frames, setFrames] = useState<{
    url: string;
    images: Record<number, string>;
  }>({ url, images: {} });
  // Grab the frames this strip shows; each lands as soon as it's decoded.
  useEffect(() => {
    if (waiting) return;
    let cancelled = false;
    for (const time of times) {
      // Keep cache hits in local state too, so eviction cannot blank a visible tile.
      void videoFrame(url, time).then((src) => {
        if (!cancelled && src)
          setFrames((current) => ({
            url,
            images: {
              ...Object.fromEntries(
                times
                  .filter((t) => current.url === url && current.images[t])
                  .map((t) => [t, current.images[t]]),
              ),
              [time]: src,
            },
          }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [url, times, waiting]);
  return (
    <div className="pointer-events-none absolute inset-0 flex bg-black/80">
      {times.map((time, i) => {
        const src =
          (frames.url === url ? frames.images[time] : null) ??
          cachedVideoFrame(url, time) ??
          // A copy just became ready: the original's tile stays until the copy's lands.
          cachedVideoFrame(fileUrl, time);
        return (
          <div
            key={i}
            className="h-full flex-1 border-r border-black/30 bg-cover bg-center last:border-r-0"
            style={src ? { backgroundImage: `url("${src}")` } : undefined}
          />
        );
      })}
    </div>
  );
}

function ImageStrip({
  slug,
  clip,
  width,
  height,
}: {
  slug: string;
  clip: ImageClip;
  width: number;
  height: number;
}) {
  const url = thumbFileUrl(useContext(TimelineThumbs), slug, clip.src);
  const count = tiles(width, height * (16 / 9), MAX_IMAGE_TILES);
  return (
    <div className="pointer-events-none absolute inset-0 flex">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="h-full flex-1 border-r border-black/20 bg-cover bg-center last:border-r-0"
          style={{ backgroundImage: `url("${url}")` }}
        />
      ))}
    </div>
  );
}

/** True for clips drawn with a film strip (the label then sits on a chip over the pictures). */
export function hasFilmstrip(track: StudioTrack, clip: StudioClip) {
  return (
    track.kind === "scene" ||
    (track.kind === "video" && "src" in clip) ||
    (track.kind === "image" && "src" in clip)
  );
}

export function ClipFilmstrip({
  track,
  clip,
  fps,
  width,
  height,
}: {
  track: StudioTrack;
  clip: StudioClip;
  fps: number;
  width: number;
  height: number;
}) {
  const source = useContext(TimelineThumbs);
  if (!source || width < 12) return null;
  if (track.kind === "scene") {
    if (!source.loaded) return null;
    return (
      <SceneStrip
        source={{ ...source, loaded: source.loaded }}
        track={track}
        clip={clip}
        width={width}
        height={height}
      />
    );
  }
  if (track.kind === "video" && "src" in clip) {
    return (
      <VideoStrip
        slug={source.slug}
        clip={clip as VideoClip}
        fps={fps}
        width={width}
        height={height}
      />
    );
  }
  if (track.kind === "image" && "src" in clip) {
    return (
      <ImageStrip
        slug={source.slug}
        clip={clip as ImageClip}
        width={width}
        height={height}
      />
    );
  }
  return null;
}
