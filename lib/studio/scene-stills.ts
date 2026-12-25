import { bundleCodeKey } from "@/lib/studio/bundle";
import { blobToDataUrl, variantSize } from "@/lib/studio/composition-props";
import type { LoadedModule, StudioCompositionProps } from "@/lib/studio/types";

import { queueStill, type StillPriority } from "@/lib/studio/still-queue";

export { queueStill, setStillsPaused, type StillPriority } from "@/lib/studio/still-queue";

// A still depends on the compiled code and its props, so it outlives a switch to another video and back.
// Film strip tiles are a few kilobytes each. A picture with `maxEdge` is far larger, so few are kept.
const tiles = new Map<string, string>();
const pictures = new Map<string, string>();
const MAX_TILES = 600;
const MAX_PICTURES = 24;

const slugPrefix = (slug: string) => JSON.stringify([slug]).slice(0, -1) + ",";

/** A project's files changed: its stills may show a replaced image, so they are drawn again. */
export function forgetStills(slug: string) {
  const prefix = slugPrefix(slug);
  for (const cache of [tiles, pictures]) {
    for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
  }
}

function remember(cache: Map<string, string>, max: number, key: string, src: string) {
  // Insertion order is age: a still that was just used moves to the young end.
  cache.delete(key);
  while (cache.size >= max) cache.delete(cache.keys().next().value!);
  cache.set(key, src);
}

export function sceneStill(
  loaded: LoadedModule,
  props: StudioCompositionProps,
  frame: number,
  signal: AbortSignal,
  maxEdge?: number,
  priority: StillPriority = "now",
): Promise<string | null> {
  if (signal.aborted) return Promise.resolve(null);
  const key = JSON.stringify([loaded.slug, bundleCodeKey(loaded.module) ?? loaded.revision, props, frame, maxEdge]);
  const cache = maxEdge ? pictures : tiles;
  const max = maxEdge ? MAX_PICTURES : MAX_TILES;
  const cached = cache.get(key);
  if (cached) {
    remember(cache, max, key, cached);
    return Promise.resolve(cached);
  }
  return queueStill(async () => {
    if (signal.aborted) return null;
    const hit = cache.get(key);
    if (hit) return hit;
    const { renderStillOnWeb } = await import("@remotion/web-renderer");
    if (signal.aborted) return null;
    const size = variantSize(props.project, props.variant);
    const result = await renderStillOnWeb({
      composition: {
        component: loaded.module.StudioComposition,
        id: "timeline-still",
        ...size,
        fps: props.project.fps,
        durationInFrames: props.project.durationInFrames,
        defaultProps: props,
      },
      inputProps: props,
      frame,
      signal,
      scale: Math.min(1, maxEdge ? maxEdge / Math.max(size.width, size.height) : 90 / size.height),
      licenseKey: "free-license",
      delayRenderTimeoutInMilliseconds: 10_000,
    });
    const src = await blobToDataUrl(
      await result.blob({ format: "jpeg", quality: maxEdge ? 0.9 : 0.75 }),
    );
    // Data URLs need no explicit revocation and remain valid in mounted tiles after eviction.
    remember(cache, max, key, src);
    return signal.aborted ? null : src;
  }, priority, signal).catch(() => null);
}
