"use client";

import { useEffect, useState } from "react";
import { Play, Pause, Mic } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useSamplePlayer } from "./VoiceSamples";
import { KOKORO_VOICES } from "@/packages/agentcut/src/studio/voice/kokoro-catalog";
import type { StudioBridge } from "@/lib/studio/bridge";

type Voice = {
  id: string;
  name: string;
  language?: string;
  accent?: string;
  gender?: string;
  previewUrl: string;
  fallbackPreviewUrl?: string;
};
type Provider = {
  id: string;
  name: string;
  configured: boolean;
  local?: boolean;
  voices: readonly Voice[];
};
const INCLUDED_PROVIDERS: Provider[] = [
  {
    id: "kokoro",
    name: "Kokoro (local)",
    configured: false,
    local: true,
    voices: KOKORO_VOICES,
  },
];
type Selection = { provider: string; voice: Voice };

export function LocalVoices({
  getBridge,
  slug,
  readOnly,
  onGenerated,
}: {
  getBridge(): StudioBridge | null;
  slug: string;
  readOnly: boolean;
  onGenerated(): void;
}) {
  const [providers, setProviders] = useState<Provider[]>(INCLUDED_PROVIDERS);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Selection | null>(null);
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const { playing, toggle } = useSamplePlayer();
  useEffect(() => {
    let alive = true;
    const bridge = getBridge();
    async function load() {
      if (!bridge)
        throw new Error(
          "Samples are ready. Connect the studio helper to create speech.",
        );
      const settings = await bridge.request<{
        providers: Provider[];
      }>("studio.voice.settings");
      const result = INCLUDED_PROVIDERS.map((p) => ({
        ...p,
        configured:
          settings.providers.find((item) => item.id === p.id)?.configured ??
          false,
      }));
      if (alive) {
        setProviders(result);
      }
    }
    void load()
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [getBridge, retry]);

  function refresh() {
    setLoading(true);
    setError("");
    setRetry((n) => n + 1);
  }
  async function create() {
    if (!selected || !text.trim() || creating) return;
    setCreating(true);
    try {
      const bridge = getBridge();
      if (!bridge) throw new Error("Connect the studio helper first.");
      const result = await bridge.request<{
        takes: ({ path: string } | { error: string })[];
      }>(
        "studio.voice.generate",
        {
          slug,
          provider: selected.provider,
          voice: selected.voice.id,
          text: text.trim(),
          name: `voice-${selected.voice.id}`,
        },
        1800_000,
      );
      if (!result.takes.some((take) => "path" in take))
        throw new Error("The voice-over could not be created. Try again.");
      onGenerated();
      setSelected(null);
      setText("");
      toast.success("Voice-over saved to project audio.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  }
  return (
    <div className="space-y-3" aria-label="Local voices">
      <p className="text-xs text-muted-foreground">
        Samples are included, so you can listen right away. The first voice-over
        you create downloads the voice model (about 93 MB).
      </p>
      <Input
        aria-label="Search local voices"
        placeholder="Search voices or accents"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="h-8"
      />
      {loading ? (
        <div role="status" className="flex gap-2 text-xs">
          <Spinner />
          Loading voices…
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="space-y-2 text-xs">
          <p>{error}</p>
          <Button size="sm" variant="outline" onClick={refresh}>
            Retry
          </Button>
        </div>
      ) : null}
      {!loading &&
      !error &&
      !providers.some((p) =>
        p.voices.some((v) =>
          `${p.name} ${v.name} ${v.language ?? ""} ${v.accent ?? ""} ${v.gender ?? ""}`
            .toLowerCase()
            .includes(query.toLowerCase()),
        ),
      ) ? (
        <p className="text-xs text-muted-foreground">No matching voices.</p>
      ) : null}
      {providers.map((p) => (
        <section key={p.id} className="space-y-2">
          <h3 className="text-xs font-semibold">{p.name}</h3>
          {!p.configured ? (
            <p className="text-xs text-muted-foreground">
              Connect the studio helper to create speech with Kokoro.{" "}
              <Button variant="link" size="xs" className="h-auto p-0 font-normal text-inherit underline" onClick={refresh}>
                Refresh
              </Button>
            </p>
          ) : null}
          {p.voices
            .filter((v) =>
              `${p.name} ${v.name} ${v.language ?? ""} ${v.accent ?? ""} ${v.gender ?? ""}`
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((v) => {
              const id = `${p.id}:${v.id}`;
              const isPlaying = playing === v.previewUrl;
              return (
                <div
                  key={id}
                  className="space-y-2 rounded-lg border bg-background/50 p-2.5"
                >
                  <div>
                    <p className="text-xs font-semibold">{v.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {[v.language, v.accent, v.gender]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggle(v.previewUrl, v.fallbackPreviewUrl)}
                      aria-label={`${isPlaying ? "Stop" : "Play"} ${v.name} (${p.id}) sample`}
                    >
                      {isPlaying ? <Pause /> : <Play />}
                      {isPlaying ? "Stop" : "Play sample"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={readOnly || !p.configured}
                      onClick={() => {
                        if (playing) toggle(playing);
                        setSelected({ provider: p.id, voice: v });
                      }}
                      aria-label={`Use ${v.name} (${p.id}) voice`}
                    >
                      <Mic />
                      Use voice
                    </Button>
                  </div>
                </div>
              );
            })}
        </section>
      ))}
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open && !creating) setSelected(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create voice-over</DialogTitle>
            <DialogDescription>
              {selected?.voice.name} · Kokoro. The audio will be saved in this
              project.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Voice-over script"
            placeholder="Write the words to speak…"
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={creating}
          />
          <Button
            onClick={() => void create()}
            disabled={creating || !text.trim() || readOnly}
          >
            {creating ? <Spinner /> : <Mic />}
            {creating ? "Creating voice-over…" : "Create voice-over"}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
