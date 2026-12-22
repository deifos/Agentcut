import { createRoot } from "react-dom/client";
import { useStudioController } from "@/components/studio/useStudioController";
import { rippleTrimEnd } from "@/lib/studio/edit";

/** The helper's side of the connection: two files, and a "changed on disk" event after each save. */
const clip = (id: string, from: number, duration: number) => ({ id, from, duration, scene: "Beat" });
const disk = {
  project: { version: 1, name: "Film", fps: 30, durationInFrames: 300, variants: { wide: { width: 1920, height: 1080 } }, defaultVariant: "wide" },
  layers: { version: 1, markers: [], tracks: [{ id: "story", name: "Story", kind: "scene", clips: [clip("a", 0, 100), clip("b", 100, 100), clip("c", 200, 100)] }] },
  refuse: false,
  offline: false,
  /** How long opening the project takes. */
  slow: 0,
};
const hash = (value: unknown) => JSON.stringify(value);
const payload = () => ({
  slug: "film", project: disk.project, layers: disk.layers, projectHash: hash(disk.project), layersHash: hash(disk.layers),
  issues: [], scenes: ["Beat"], projectValid: true, layersValid: true,
});

class FakeHelper {
  static current: FakeHelper;
  static OPEN = 1;
  readyState = 1;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor() { FakeHelper.current = this; setTimeout(() => this.onopen?.(), 0); }
  close() {}
  emit(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  changed() { setTimeout(() => this.emit({ type: "studio.event", event: "studio.project", data: payload() }), 60); }
  send(text: string) {
    const { type, id, method, params } = JSON.parse(text);
    if (type !== "studio.request") return;
    let result: unknown = {};
    let error: unknown;
    if (method === "studio.info") result = { projects: [{ slug: "film", name: "Film" }] };
    if (method === "studio.project.open" && disk.offline) error = { message: "offline" };
    else if (method === "studio.project.open") result = { ...payload(), dir: "", bundle: null, assets: [], chat: { sessionId: null, messages: [], running: null } };
    if (method === "studio.assets.list") result = { assets: [], library: [] };
    if (method === "studio.project.write") { disk.project = params.project; this.changed(); }
    if (method === "studio.layers.write") {
      if (disk.refuse) error = { code: "invalid", message: "refused" };
      else if (params.baseHash !== hash(disk.layers)) error = { code: "conflict", message: "conflict" };
      else { disk.layers = params.layers; result = { layersHash: hash(disk.layers), issues: [] }; this.changed(); }
    }
    setTimeout(() => this.emit({ type: "studio.response", id, result, error }), method === "studio.project.open" ? disk.slow : 0);
  }
}
Object.assign(window, { WebSocket: FakeHelper });

const starts = (layers: typeof disk.layers | null) => layers?.tracks[0].clips.map((item) => item.from).join(" ");

function Page() {
  const studio = useStudioController();
  const { doc } = studio;
  Object.assign(window, {
    disk,
    state: () => ({
      shown: `${starts(doc?.layers as typeof disk.layers)} / ${doc?.project?.durationInFrames}`,
      saved: `${starts(disk.layers)} / ${disk.project.durationInFrames}`,
    }),
    /** The agent moves the last clip on disk. */
    agentEdit: (from: number) => {
      disk.layers = structuredClone(disk.layers);
      disk.layers.tracks[0].clips[2].from = from;
      FakeHelper.current.changed();
    },
    rebuilt: () => FakeHelper.current.changed(),
    undo: studio.undo,
    redo: studio.redo,
    trim: (end: number) => {
      const total = doc!.project!.durationInFrames;
      const result = rippleTrimEnd(doc!.layers!, "a", end, total);
      studio.commitLayers(result.layers, doc!.layers!, total + result.delta);
    },
  });
  return null;
}

createRoot(document.getElementById("root")!).render(<Page />);
