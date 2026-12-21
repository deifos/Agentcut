import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { PlayerRef } from "@remotion/player";
import { StudioPreview } from "@/components/studio/StudioPreview";
import { usePlayheadReset, usePlaying } from "@/components/studio/usePlaying";
import { TooltipProvider } from "@/components/ui/tooltip";
import { runStudioTool } from "@/lib/studio/agent-tools";
import { createFrameStore } from "@/lib/studio/frame-store";
import type { LoadedModule, StudioDoc } from "@/lib/studio/types";

const frameStore = createFrameStore();
const docOf = (slug: string) => ({
  slug, layersHash: null, projectHash: null, issues: [], scenes: [], dir: null,
  project: { version: 1, name: slug, fps: 30, durationInFrames: 900, background: "#000", defaultVariant: "wide", fonts: [],
    variants: { wide: { width: 640, height: 360 }, mobile: { width: 360, height: 640 } } },
  layers: { version: 1, tracks: [], markers: [] },
}) as unknown as StudioDoc;
const loadedOf = (slug: string, revision: number) =>
  ({ slug, revision, module: { StudioComposition: () => <div>{slug}</div> } }) as unknown as LoadedModule;

function Page() {
  const [state, setState] = useState({ doc: docOf("alpha"), loaded: loadedOf("alpha", 1) as LoadedModule | null, variant: "wide" });
  const [playing, setPlaying] = usePlaying(state.doc.slug);
  usePlayheadReset(frameStore, state.doc.slug);
  const playerRef = useRef<PlayerRef | null>(null);
  const change = (next: Partial<typeof state>) => flushSync(() => setState((current) => ({ ...current, ...next })));
  Object.assign(window, { api: {
    // Like the controller: the project first, its code once it has loaded.
    open: (slug: string) => change({ doc: docOf(slug), loaded: null }),
    load: (slug: string, revision: number) => change({ loaded: loadedOf(slug, revision) }),
    variant: (variant: string) => change({ variant }),
    play: () => playerRef.current?.play(),
    frame: () => frameStore.get(),
    // An agent's frame check for `project` while alpha is open; the wait for another project never ends.
    capture: (project: string) => runStudioTool("studio_capture_frames", { project }, {
      getDoc: () => docOf("alpha"),
      waitForProject: () => new Promise(() => {}),
    } as unknown as Parameters<typeof runStudioTool>[2]).then(() => "ran", (error: Error) => error.message),
    state: () => ({ playing, player: playerRef.current?.isPlaying() ?? null }),
  } });
  return (
    <TooltipProvider>
      <div style={{ width: 800, height: 600 }}>
        <StudioPreview doc={state.doc} loaded={state.loaded} bundle={null} moduleError={null} variant={state.variant}
          frameStore={frameStore} playerRef={playerRef} selection={[]} playing={playing} onPlayingChange={setPlaying} />
      </div>
    </TooltipProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
