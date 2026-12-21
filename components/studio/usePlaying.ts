import { useCallback, useLayoutEffect, useState } from "react";
import type { FrameStore } from "@/lib/studio/frame-store";

/**
 * Whether the preview plays. It belongs to the open project: opening another one stops it, so the new
 * project's player doesn't carry on (StudioPreview resumes a player that remounts while playing).
 */
export function usePlaying(slug: string | null) {
  const [playingSlug, setPlayingSlug] = useState<string | null>(null);
  if (playingSlug !== null && playingSlug !== slug) setPlayingSlug(null);
  const setPlaying = useCallback((value: boolean) => setPlayingSlug(value ? slug : null), [slug]);
  return [playingSlug !== null && playingSlug === slug, setPlaying] as const;
}

/**
 * A project opens at its start. This resets once the previous project's player is off the page: while
 * it plays, it can still report a frame after the project was switched.
 */
export function usePlayheadReset(frameStore: FrameStore, slug: string | null) {
  useLayoutEffect(() => {
    frameStore.set(0);
  }, [slug, frameStore]);
}
