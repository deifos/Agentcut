"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
  useReactFlow,
  type ReactFlowInstance,
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type XYPosition,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Clapperboard, Film, Plus, Play, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import type { StudioBridge } from "@/lib/studio/bridge";
import { studioFileUrl } from "@/lib/studio/file-url";
import { sceneStill } from "@/lib/studio/scene-stills";
import { buildInputProps } from "@/lib/studio/composition-props";
import type { TimelineThumbSource } from "./timeline-thumbs";
import type { StudioLayers, AssetEntry } from "@/lib/studio/types";
import { videoPoster } from "@/lib/studio/video-poster";
import { CARD_STEP, freeCardSlot } from "@/lib/studio/canvas-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { RadioGroup, RadioGroupRow } from "@/components/ui/radio-group";
import { confirmDestructive } from "./ConfirmHost";
import Image from "next/image";

const CARD_POSTER_EDGE = 1024;
const CANVAS_READ_PAUSE_MS = 1000;
// Card pictures by project, kept while the page is open: only the open video can draw a new one.
const cardStills = new Map<string, string>();

interface Source {
  recording?: boolean;
  id: string;
  project: string;
  path: string;
  name: string;
}
interface Poster {
  project: string;
  path: string;
  seconds: number;
}
interface FrameSize {
  width: number;
  height: number;
}
interface Cut {
  size?: FrameSize;
  slug: string;
  clip: string;
  title: string;
  version: string;
  sourceOnly?: boolean;
  seconds: number;
  sources: string[];
  poster?: Poster;
}
interface Canvas {
  group: string;
  cuts: Cut[];
  sources: Source[];
}
type Card = Node<
  {
    title: string;
    source?: boolean;
    /** A copy shows the video it was copied from under its own name. */
    copyOf?: string;
    hasCopies?: boolean;
    /** A card with no saved position goes next to this one: the video it was copied from. */
    anchor?: string;
    hide?: () => void;
    remove?: () => void;
    ratio?: number;
    active?: boolean;
    still?: string;
    poster?: Poster;
    duration?: number;
    current?: string;
    preview?: (bounds: DOMRect) => void;
  },
  "card"
>;

function Thumb({ poster }: { poster?: Poster }) {
  const [picture, setPicture] = useState("");
  const url = poster && studioFileUrl(poster.project, poster.path);
  const seconds = poster?.seconds ?? 0;
  useEffect(() => {
    let live = true;
    if (url)
      void videoPoster(url, seconds, CARD_POSTER_EDGE)
        .then((image) => {
          if (live) setPicture(image);
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [url, seconds]);
  return picture ? (
    <Image
      alt=""
      draggable={false}
      unoptimized
      width={160}
      height={90}
      src={picture}
      className="size-full object-cover"
    />
  ) : (
    <Film className="size-7 opacity-50" />
  );
}

function CanvasCard({ data }: NodeProps<Card>) {
  const seconds = Math.round(data.duration ?? 0);
  const ratio = data.ratio ?? 16 / 9;
  return (
    <div
      // A tall video keeps its narrow picture. The card stays wide enough to read its name.
      style={{ width: Math.max(136, Math.min(192, 148 * ratio + 10)) }}
      className={`overflow-hidden rounded-xl border bg-background p-1 shadow-sm ${data.active ? "ring-2 ring-violet-500" : "border-border"}`}
    >
      <Handle
        type={data.source ? "source" : "target"}
        position={data.source ? Position.Right : Position.Left}
        isConnectable={false}
      />
      {data.hasCopies && <Handle type="source" position={Position.Right} isConnectable={false} />}
      <div
        style={{ aspectRatio: ratio, width: Math.min(182, 148 * ratio) }}
        className="relative mx-auto flex items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
      >
        {data.still ? <Image draggable={false} alt="" width={160} height={90} unoptimized src={data.still} className="size-full object-cover" /> :
          <Thumb key={JSON.stringify(data.poster)} poster={data.poster} />}
        {data.source ? (
          <span className="absolute left-1.5 top-1.5 rounded bg-background/90 px-1.5 text-[10px] font-semibold">
            Source
          </span>
        ) : (
          <>
            <Button variant="plain"
              type="button"
              aria-label={`Preview ${data.title}`}
              onClick={(event) => {
                event.stopPropagation();
                data.preview?.(event.currentTarget.parentElement!.getBoundingClientRect());
              }}
              className="nodrag absolute bottom-2 left-2 grid size-6 place-items-center rounded-full bg-black/75 text-white"
            >
              <Play className="size-3 fill-current" />
            </Button>
            <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1 text-[11px] text-white">
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
            </span>
          </>
        )}
      </div>
      <div className="flex items-center gap-1 pl-1.5">
        <span
          className="min-w-0 flex-1 truncate text-xs font-semibold"
          title={data.title}
        >
          {data.title}
        </span>
        <div className="nodrag nopan" onClick={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Actions for ${data.title}`}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                {data.source ? (
                  <DropdownMenuItem onSelect={data.hide}>
                    Hide source from canvas
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem variant="destructive" onSelect={data.remove}>
                    Delete video
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {data.copyOf && (
        <div
          className="truncate px-1.5 pb-1 text-[10px] text-muted-foreground"
          title={`Copy of ${data.copyOf}`}
        >
          Copy of {data.copyOf}
        </div>
      )}
    </div>
  );
}
// Position changes move the wrapper. The card contents depend only on its data.
const nodeTypes = { card: memo(CanvasCard, (previous, next) => previous.data === next.data) };

type NewVideo = "blank" | "assets" | "copy";

/** The name the project list uses: a copy adds its own name to the video it came from. */
function fullName(cut: Cut) {
  return cut.slug === cut.clip ? cut.title : cut.title + " · " + cut.version;
}

type Props = {
  activeSize?: FrameSize;
  slug: string;
  bridge: StudioBridge;
  revision: unknown;
  assets: AssetEntry[];
  thumbSource: TimelineThumbSource | null;
  layers?: StudioLayers | null;
  layersHash: string | null;
  open: (slug: string) => Promise<void>;
  preview: (slug: string, bounds: DOMRect) => void;
  flush: () => Promise<void>;
  deleteCut: (slug: string, next?: string) => Promise<boolean>;
  upload: (files: File[]) => Promise<void>;
  getActive: () => string | undefined;
};

export default function ClipCanvas(props: Props) {
  const { slug, bridge, revision, assets, layersHash } = props;
  const [result, setResult] = useState<{ slug: string; board: Canvas } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // Each read makes the helper go through the canvas's projects on disk, and while the agent writes files
  // the reasons to read again arrive many times a second. So: one read at a time, then one more after a pause.
  const reading = useRef(false);
  const wanted = useRef<string | null>(null);
  const pause = useRef<{ timer: ReturnType<typeof setTimeout>; slug: string } | null>(null);
  useEffect(() => {
    // Another video does not sit out the pause: the pause is for reading the same one again.
    if (pause.current && pause.current.slug !== slug) {
      clearTimeout(pause.current.timer);
      pause.current = null;
      reading.current = false;
    }
    if (reading.current) {
      wanted.current = slug;
      return;
    }
    reading.current = true;
    wanted.current = null;
    const next = () => {
      pause.current = null;
      reading.current = false;
      if (wanted.current !== null) setRetry((value) => value + 1);
    };
    bridge
      .request<Canvas>("studio.canvas.read", { project: slug })
      .then((board) => {
        setResult({ slug, board });
        setError("");
      })
      .catch((e) => setError(String(e)))
      // No cleanup cancels this: the runs that were turned away wait for it.
      .finally(() => {
        if (wanted.current !== null && wanted.current !== slug) next();
        else pause.current = { timer: setTimeout(next, CANVAS_READ_PAUSE_MS), slug };
      });
  }, [slug, bridge, revision, assets, layersHash, retry]);
  useEffect(() => {
    const siblings = new Set(result?.board.cuts.map((cut) => cut.slug));
    siblings.delete(slug);
    const changed = (event: unknown) => {
      if (siblings.has((event as { slug: string }).slug))
        setRetry((value) => value + 1);
    };
    const offLayers = bridge.on("studio.project", changed);
    const offAssets = bridge.on("studio.assets", changed);
    return () => {
      offLayers();
      offAssets();
    };
  }, [result, slug, bridge]);
  if (error)
    return (
      <div className="p-4 text-sm">
        {error} <Button variant="outline" size="xs" onClick={() => setRetry((n) => n + 1)}>Retry</Button>
      </div>
    );
  if (!result)
    return (
      <div className="p-4 text-xs text-muted-foreground">Loading canvas…</div>
    );
  if (result.slug !== slug && !result.board.cuts.some((c) => c.slug === slug))
    return null;
  return <Board key={result.board.group} {...props} board={result.board} />;
}

function Board({
  board,
  assets,
  thumbSource,
  layers,
  activeSize,
  slug,
  bridge,
  open,
  preview,
  flush,
  deleteCut,
  upload,
  getActive,
}: Props & { board: Canvas }) {
  const key = "agentcut.canvas.positions." + board.group;
  const [positions] = useState<Record<string, XYPosition>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
    } catch {
      return {};
    }
  });
  const [draft, setDraft] = useState<{ slug: string; kind: NewVideo } | null>(null);
  const form = draft?.slug === slug ? draft.kind : null;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const gate = useRef(false);
  const [stills, setStills] = useState<Record<string, string>>(() => Object.fromEntries(cardStills));
  const project = thumbSource?.project;
  const variant = thumbSource?.variant;
  const loaded = thumbSource?.loaded;
  useEffect(() => {
    if (!project || !variant || !layers || loaded?.slug !== slug || !loaded) return;
    const visual = layers.tracks.filter(track => !track.hidden && ["scene", "image", "video", "text"].includes(track.kind))
      .flatMap(track => track.clips).sort((a,b) => a.from - b.from)[0];
    if (!visual) return;
    const controller = new AbortController();
    const frame = Math.min(project.durationInFrames - 1, visual.from + Math.min(Math.floor(visual.duration / 2), project.fps));
    void sceneStill(loaded, buildInputProps(slug, project, layers, variant), frame, controller.signal, CARD_POSTER_EDGE, "card").then(src => {
      if (!src || controller.signal.aborted) return;
      cardStills.set(slug, src);
      setStills(previous => ({ ...previous, [slug]: src }));
    });
    return () => controller.abort();
  }, [slug, project, variant, layers, loaded]);
  const render = assets.filter(file => file.kind === "video" && file.path.startsWith("renders/"))
    .sort((a,b) => b.updatedAt - a.updatedAt)[0];
  // A video and its copies share `clip`. Each one is a card. The original leads its family.
  const families = new Map<string, Cut[]>();
  for (const cut of board.cuts) {
    if (
      cut.sourceOnly &&
      !board.cuts.some(
        (other) => other.clip === cut.clip && other.slug !== cut.slug,
      )
    )
      continue;
    const family = families.get(cut.clip) ?? [];
    if (cut.slug === cut.clip) family.unshift(cut);
    else family.push(cut);
    families.set(cut.clip, family);
  }
  const videos = [...families.values()].flat();
  const hiddenKey = key + ".hiddenSources";
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(hiddenKey) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  function hideSources(ids: string[]) {
    setHidden(ids);
    try {
      localStorage.setItem(hiddenKey, JSON.stringify(ids));
    } catch {}
  }
  async function remove(cut: Cut) {
    const copies = videos.filter((other) => other.clip === cut.slug && other.slug !== cut.slug).length;
    const confirmed = await confirmDestructive({
      title: `Delete video “${fullName(cut)}”?`,
      description:
        "Permanently deletes this video's project files, local assets, chat, and exports." +
        (copies ? ` Its ${copies === 1 ? "copy stays" : copies + " copies stay"} on the canvas.` : ""),
      action: "Delete video",
    });
    if (!confirmed || getActive() !== slug) return;
    const survivors = board.cuts.filter((c) => c.slug !== cut.slug);
    const next = survivors.find((c) => c.clip === cut.clip) ?? survivors[0];
    await deleteCut(cut.slug, next?.slug);
  }
  // The helper also indexes timeline assets for the agent. Only source recordings
  // and independent edits belong on the board once the workspace contains a video.
  const recordings = board.sources.filter(source =>
    families.size === 0 || source.recording || source.path.startsWith("assets/canvas-sources/") ||
    source.path.startsWith("library:canvas/")
  );
  const visibleSources = recordings.filter(source => !hidden.includes(source.id));
  const visibleIds = new Set(visibleSources.map(source => source.id));
  const nodes: Card[] = visibleSources
    .map((s, index) => ({
      id: "src:" + s.id,
      type: "card",
      position: { x: 0, y: index * 180 },
      data: {
        title: s.name,
        source: true,
        hide: () => hideSources([...hidden, s.id]),
        poster: /\.(mp4|mov|webm|m4v)$/i.test(s.path)
          ? { ...s, seconds: 0.1 }
          : undefined,
      },
    }));
  const edges: Edge[] = [];
  // Three cards to a row. A family stays on one row when it fits.
  const left = visibleSources.length ? 270 : 0;
  let column = 0;
  let row = 0;
  for (const family of families.values()) {
    if (column && column + family.length > 3) {
      column = 0;
      row++;
    }
    const original = family[0].slug === family[0].clip ? family[0] : undefined;
    for (const cut of family) {
      if (column === 3) {
        column = 0;
        row++;
      }
      const copy = cut.slug !== cut.clip;
      const size = cut.slug === slug ? (activeSize ?? cut.size) : cut.size;
      nodes.push({
        id: cut.slug,
        type: "card",
        position: { x: left + column * CARD_STEP.x, y: row * CARD_STEP.y },
        ariaLabel: fullName(cut),
        data: {
          title: copy ? cut.version : cut.title,
          copyOf: copy ? cut.title : undefined,
          hasCopies: cut === original && family.length > 1,
          anchor: copy && original ? original.slug : undefined,
          ratio: size && size.width / size.height,
          duration: cut.seconds,
          still: stills[cut.slug],
          poster: cut.poster ?? (cut.slug === slug && render ? { project: slug, path: render.path, seconds: 1 } : undefined),
          active: cut.slug === slug,
          remove: () => void remove(cut),
          current: cut.slug,
          preview: async (bounds) => {
            if (getActive() !== cut.slug) await open(cut.slug);
            if (getActive() === cut.slug) preview(cut.slug, bounds);
          },
        },
      });
      column++;
      if (copy && original)
        edges.push({
          id: JSON.stringify(["copy", cut.slug]),
          source: original.slug,
          target: cut.slug,
          style: { stroke: "#8b8b8b", strokeDasharray: "4 4" },
        });
      if (cut.slug !== slug) continue;
      for (const source of cut.sources.filter((id) => visibleIds.has(id)))
        edges.push({
          id: JSON.stringify([source, cut.slug]),
          source: "src:" + source,
          target: cut.slug,
          style: { stroke: "#9678d4" },
        });
    }
  }
  // Cards were arranged by hand: one without a saved place must not land on another.
  if (nodes.some((n) => positions[n.id])) {
    const placed = nodes.flatMap((n) => (positions[n.id] ? [positions[n.id]] : []));
    for (const n of nodes) {
      const anchor = n.data.anchor ? positions[n.data.anchor] : undefined;
      n.position =
        positions[n.id] ??
        freeCardSlot(anchor ? { x: anchor.x + CARD_STEP.x, y: anchor.y } : n.position, placed);
      if (!positions[n.id]) placed.push(n.position);
    }
  }
  const active = board.cuts.find((c) => c.slug === slug);
  const usedSources = visibleSources
    .filter((source) => active?.sources.includes(source.id))
    .map((source) => source.name)
    .join(", ");
  const editing = active && fullName(active);
  async function create() {
    if (!form || !name.trim() || gate.current) return;
    gate.current = true;
    setBusy(true);
    try {
      await flush();
      const cut = await bridge.request<{ slug: string }>(
        "studio.canvas.create",
        {
          project: slug,
          kind: form === "copy" ? "version" : "clip",
          reuseAssets: form === "assets",
          name: name.trim(),
        },
        600_000,
      );
      if (getActive() === slug) await open(cut.slug);
      setDraft(null);
    } catch (e) {
      toast.error(String(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Clip canvas"
      className="flex h-full min-h-0 flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void upload(Array.from(e.dataTransfer.files)).catch((e) =>
          toast.error(String(e)),
        );
      }}
    >
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-xs">
        <span className="mr-auto flex items-center gap-1.5">
          <Clapperboard className="size-4" />
          {videos.length} {videos.length === 1 ? "video" : "videos"}
        </span>
        {recordings.some(source => hidden.includes(source.id)) && (
          <Button size="sm" variant="ghost" onClick={() => hideSources([])}>
            Show hidden sources
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setDraft({ slug, kind: "blank" });
            setName("");
          }}
        >
          <Plus data-icon="inline-start" />
          New video
        </Button>
      </div>
      <Dialog
        open={Boolean(form)}
        onOpenChange={(open) => {
          if (!open && !busy) setDraft(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New video</DialogTitle>
            <DialogDescription>
              Every video is its own card on this canvas, with its own timeline, chat and exports.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            {active && !active.sourceOnly && (
              <RadioGroup
                aria-label="Start from"
                className="gap-1.5"
                value={form ?? "blank"}
                disabled={busy}
                onValueChange={(kind) => setDraft({ slug, kind: kind as NewVideo })}
              >
                {(
                  [
                    ["blank", "Blank video", "An empty timeline and no files. Add footage or ask the agent to build it."],
                    ["assets", "Blank video with the same files", `An empty timeline with the images, footage and audio of “${fullName(active)}”. Use it for the next part of a series.`],
                    ["copy", `Copy of “${fullName(active)}”`, "The same timeline, scenes and files. Use it to try a different edit. The original stays as it is."],
                  ] as const
                ).map(([kind, label, hint]) => (
                  <RadioGroupRow key={kind} value={kind} className="items-start border py-2">
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm">{label}</span>
                      <span className="font-normal text-muted-foreground">{hint}</span>
                    </span>
                  </RadioGroupRow>
                ))}
              </RadioGroup>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="canvas-cut-name">
                {form === "copy" ? "Name of the copy" : "Title"}
              </Label>
              <Input
                id="canvas-cut-name"
                autoFocus
                required
                maxLength={120}
                placeholder={form === "copy" ? "Shorter opening" : form === "assets" ? "Part 2" : undefined}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              {form === "copy" && active && (
                <p className="text-xs text-muted-foreground">
                  Projects list it as “{active.title} · {name.trim() || "name"}”.
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {busy ? "Creating…" : form === "copy" ? "Create copy" : "Create video"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <div className="min-h-0 flex-1">
        <CardGraph
          definitions={nodes}
          edges={edges}
          storageKey={key}
          slug={slug}
          open={open}
        />
      </div>
      <div className="truncate border-t px-3 py-1.5 text-xs">
        {active?.sourceOnly ? (
          videos.length ? (
            "Select a video to edit its timeline."
          ) : (
            "Drop a recording here, then ask the agent to cut videos from it."
          )
        ) : (
          <>
            Editing <strong>{editing}</strong>
            {usedSources && (
              <span title={usedSources}> · Uses {usedSources}</span>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function CardGraph({
  definitions,
  edges,
  storageKey,
  slug,
  open,
}: {
  definitions: Card[];
  edges: Edge[];
  storageKey: string;
  slug: string;
  open: Props["open"];
}) {
  const [initialNodes] = useState(definitions);
  const flow = useRef<ReactFlowInstance<Card, Edge> | null>(null);
  return (
    <ReactFlow
      className="studio-clip-flow"
      defaultNodes={initialNodes}
      onInit={instance => { flow.current = instance; }}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.16, maxZoom: 1.2 }}
      minZoom={0.1}
      nodesConnectable={false}
      deleteKeyCode={null}
      onNodeClick={(_, n) => {
        if (n.data.current && n.data.current !== slug)
          void open(n.data.current);
      }}
      onNodeDragStop={(_, node, moved) => {
        try {
          const saved = Object.fromEntries(
            (flow.current?.getNodes() ?? []).map(card => [card.id, card.position]),
          );
          for (const card of moved) saved[card.id] = card.position;
          saved[node.id] = node.position;
          localStorage.setItem(storageKey, JSON.stringify(saved));
        } catch {}
      }}
    >
      <SyncCardDefinitions definitions={definitions} />
      <Background gap={16} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

// React Flow owns live positions. Update the graph only when the workspace data changes.
function SyncCardDefinitions({ definitions }: { definitions: Card[] }) {
  const { setNodes, fitView } = useReactFlow<Card, Edge>();
  const previous = useRef(definitions);
  useEffect(() => {
    if (previous.current === definitions) return;
    const known = new Set(previous.current.map(definition => definition.id));
    previous.current = definitions;
    setNodes(current => {
      const byId = new Map(current.map(node => [node.id, node]));
      const taken = current.map(node => node.position);
      return definitions.map(definition => {
        const existing = byId.get(definition.id);
        if (existing) return { ...existing, ...definition, position: existing.position };
        // A new copy lands beside its original, wherever that card was dragged to, and on no other card.
        const beside = definition.data.anchor ? byId.get(definition.data.anchor)?.position : undefined;
        const position = freeCardSlot(
          beside ? { x: beside.x + CARD_STEP.x, y: beside.y } : definition.position,
          taken,
        );
        taken.push(position);
        return { ...definition, position };
      });
    });
    // Bring a new video into view. React Flow fits once it has measured the card.
    if (definitions.some(definition => !definition.data.source && !known.has(definition.id)))
      void fitView({ padding: 0.16, maxZoom: 1.2, duration: 300 });
  }, [definitions, setNodes, fitView]);
  return null;
}
