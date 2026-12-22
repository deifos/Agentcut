"use client";

import { Video, Images, Upload, Smartphone } from "lucide-react";
import { phoneAssetDetails } from "@/lib/studio/phone-assets";
import {
  phoneUploadFingerprint,
  resumePhoneUpload,
  type PendingPhoneUpload as Pending,
} from "@/lib/studio/phone-upload";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { createPhoneResultLink } from "@/lib/studio/phone-result";
import {
  PHONE_MAX_ASSETS,
  phoneAssetKind,
  type PhoneAsset,
  DEFAULT_PHONE_EDITING,
  validatePhoneEditing,
  PHONE_API,
  PHONE_CHUNK,
  PHONE_MAX_BYTES,
  PHONE_TTL,
  PhoneRequestError,
  phoneSecret,
  phoneRequest,
  sealPhone,
  validatePhoneManifest,
  decodeSecret,
  type PhoneConnection,
  type PhoneJob,
} from "@/lib/studio/phone";

const STORAGE = "agentcut.phone.v1";
const LABELS: Record<PhoneJob["stage"], string> = {
  uploading: "Upload not complete",
  waiting: "Waiting for computer",
  receiving: "Computer is receiving assets",
  editing: "Editing on your computer",
  rendering: "Creating the finished video",
  returning: "Sending the result",
  done: "Video ready",
  error: "Job stopped. Check the project or helper on your computer.",
};
type Pairing = { id: string; invite: string; secret: string };

function initialPhoneState() {
  const initial = {
    connection: null as PhoneConnection | null,
    pairing: null as Pairing | null,
    pending: null as Pending | null,
    prompt: "",
    auto: false,
    editing: { ...DEFAULT_PHONE_EDITING },
    error: "",
  };
  try {
    const hash = new URLSearchParams(location.hash.slice(1));
    const id = hash.get("id"),
      invite = hash.get("invite"),
      secret = hash.get("key");
    if (id && invite && secret) {
      if (!/^[a-f0-9-]{36}$/.test(id))
        throw new Error("The connection link is invalid.");
      decodeSecret(invite);
      decodeSecret(secret);
      initial.pairing = { id, invite, secret };
    }
    if (!initial.pairing) {
      const savedPairing = sessionStorage.getItem(`${STORAGE}.pairing`);
      if (savedPairing) initial.pairing = JSON.parse(savedPairing);
    }
    const saved = localStorage.getItem(STORAGE);
    if (saved) {
      const c = JSON.parse(saved) as PhoneConnection;
      decodeSecret(c.secret);
      decodeSecret(c.token);
      if (!/^[a-f0-9-]{36}$/.test(c.id))
        throw new Error("Connect this phone again.");
      initial.connection = c;
      if (initial.pairing?.id === c.id) initial.pairing = null;
    }
    initial.prompt = localStorage.getItem(`${STORAGE}.prompt`) || "";
    const editing = localStorage.getItem(`${STORAGE}.editing`);
    // A stale preference must not prevent an interrupted upload from resuming.
    if (editing) {
      try {
        initial.editing = validatePhoneEditing(JSON.parse(editing));
      } catch {
        /* Keep the defaults for new uploads. */
      }
    }
    initial.auto = localStorage.getItem(`${STORAGE}.auto`) === "true";
    initial.pending = JSON.parse(
      localStorage.getItem(`${STORAGE}.pending`) || "null",
    );
  } catch (e) {
    initial.error = e instanceof Error ? e.message : String(e);
  }
  return initial;
}

export function PhoneApp() {
  const [initial] = useState(initialPhoneState);
  const [connection, setConnection] = useState(initial.connection);
  const [pairing, setPairing] = useState(initial.pairing);
  const [files, setFiles] = useState<File[]>([]);
  const [presence, setPresence] = useState<{
    online?: boolean;
    transferVersion?: number;
  } | null>(null);
  const [transferLabel, setTransferLabel] = useState("");
  const [prompt, setPrompt] = useState(initial.prompt);
  const [auto, setAuto] = useState(initial.auto);
  const [editing, setEditing] = useState(initial.editing);
  const [jobs, setJobs] = useState<PhoneJob[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(initial.error);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const working = useRef(false);
  const pending = useRef<Pending | null>(initial.pending);

  useEffect(() => {
    if (initial.pairing)
      sessionStorage.setItem(
        `${STORAGE}.pairing`,
        JSON.stringify(initial.pairing),
      );
    if (location.hash) history.replaceState(null, "", location.pathname);
    const changed = () => {
      const next = initialPhoneState();
      if (next.pairing) {
        setPairing(next.pairing);
        sessionStorage.setItem(
          `${STORAGE}.pairing`,
          JSON.stringify(next.pairing),
        );
      }
      if (next.error) setError(next.error);
      history.replaceState(null, "", location.pathname);
    };
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, [initial]);

  useEffect(() => {
    if (!connection) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await (
          await phoneRequest(connection.id, connection.token, "jobs")
        ).json();
        if (!disposed) {
          setJobs(data.jobs);
          setPresence({
            ...data,
            online: Boolean(
              data.desktopSeen && Date.now() - data.desktopSeen < 20000,
            ),
          });
          setMessage("");
        }
      } catch (e) {
        if (!disposed) setPresence(null);
        if (
          !disposed &&
          e instanceof PhoneRequestError &&
          [401, 410].includes(e.status)
        ) {
          localStorage.removeItem(STORAGE);
          localStorage.removeItem(`${STORAGE}.pending`);
          sessionStorage.removeItem(`${STORAGE}.pairing`);
          pending.current = null;
          setPresence(null);
          setConnection(null);
          setJobs([]);
        }
        if (!disposed)
          setMessage(
            e instanceof Error
              ? e.message
              : "Cannot reach the transfer service.",
          );
      }
      if (!disposed) timer = setTimeout(() => void poll(), 5000);
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [connection]);
  useEffect(() => {
    if (!busy) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [busy]);

  async function pair() {
    if (!pairing || working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      // Keep the same token on a network retry, including after a reload.
      const claimKey = `${STORAGE}.claim.${pairing.id}`;
      const token = localStorage.getItem(claimKey) || phoneSecret();
      localStorage.setItem(claimKey, token);
      await phoneRequest(pairing.id, pairing.invite, "claim", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      const c = { id: pairing.id, token, secret: pairing.secret };
      localStorage.setItem(STORAGE, JSON.stringify(c));
      setConnection(c);
      setPairing(null);
      sessionStorage.removeItem(`${STORAGE}.pairing`);
      pending.current = null;
      localStorage.removeItem(`${STORAGE}.pending`);
      localStorage.removeItem(claimKey);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function send(selectedFiles: File[]) {
    if (!connection || working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    setProgress(0);
    try {
      const total = selectedFiles.reduce((sum, file) => sum + file.size, 0);
      if (
        !selectedFiles.length ||
        selectedFiles.length > PHONE_MAX_ASSETS ||
        total > PHONE_MAX_BYTES ||
        selectedFiles.some((f) => !f.size)
      )
        throw new Error(
          "Choose up to 50 non-empty files, totaling no more than 1 GB.",
        );
      setTransferLabel("Checking files...");
      const live = await (
        await phoneRequest(connection.id, connection.token, "jobs")
      ).json();
      setPresence({
        ...live,
        online: Boolean(
          live.desktopSeen && Date.now() - live.desktopSeen < 20000,
        ),
      });
      const resumed = resumePhoneUpload(
        pending.current,
        connection.id,
        selectedFiles,
      );
      const version = resumed?.version ?? (live.transferVersion === 2 ? 2 : 1);
      const legacy = version === 1;
      if (version === 2 && live.transferVersion !== 2)
        throw new Error(
          "Restart the updated computer helper before resuming this batch.",
        );
      if (
        legacy &&
        (selectedFiles.length !== 1 ||
          phoneAssetKind(
            selectedFiles[0].name.split(".").pop()?.toLowerCase() || "",
          ) !== "video")
      )
        throw new Error(
          "Update and start the computer helper to send multiple files, images, or audio. The transfer service also needs the latest update.",
        );
      const assets: PhoneAsset[] = [];
      for (const file of selectedFiles)
        assets.push(await phoneAssetDetails(file));
      const selected = new Blob(selectedFiles);
      pending.current = resumed ?? {
        id: crypto.randomUUID(),
        fingerprint: phoneUploadFingerprint(connection.id, selectedFiles),
        prompt: prompt.trim(),
        editing: { ...editing },
        version,
      };
      const p = pending.current;
      const manifest = validatePhoneManifest(
        {
          ...assets[0],
          name:
            assets.length === 1
              ? assets[0].name
              : `${assets.length} assets from phone`,
          prompt: p.prompt,
          editing: p.editing,
          bytes: total,
          ...(legacy ? {} : { version: 2, assets }),
        },
        total,
      );
      if (new TextEncoder().encode(JSON.stringify(manifest)).length > 65508)
        throw new Error(
          "File names and instructions are too long. Shorten them and try again.",
        );
      localStorage.setItem(`${STORAGE}.pending`, JSON.stringify(p));
      localStorage.setItem(`${STORAGE}.prompt`, prompt);
      const job = (await (
        await phoneRequest(connection.id, connection.token, "jobs", {
          method: "POST",
          body: JSON.stringify({ id: p.id, bytes: selected.size }),
        })
      ).json()) as PhoneJob & { input?: number[] };
      if (job.stage === "uploading") {
        for (let n = 0; n < job.chunks; n++) {
          let offset = 0;
          const assetIndex = assets.findIndex((a) => {
            offset += a.bytes;
            return offset > n * PHONE_CHUNK;
          });
          setTransferLabel(
            `Sending ${assetIndex + 1} of ${assets.length}: ${assets[assetIndex].name}`,
          );
          if (job.input?.includes(n)) {
            setProgress(Math.round(((n + 1) / job.chunks) * 100));
            continue;
          }
          const data = new Uint8Array(
            await selected
              .slice(n * PHONE_CHUNK, (n + 1) * PHONE_CHUNK)
              .arrayBuffer(),
          );
          const sealed = await sealPhone(
            connection.secret,
            job.id,
            `input/${n}`,
            data,
          );
          let lastError: unknown;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              await phoneRequest(
                connection.id,
                connection.token,
                `jobs/${job.id}/input/${n}`,
                { method: "PUT", body: sealed },
              );
              lastError = null;
              break;
            } catch (e) {
              lastError = e;
              await new Promise((resolve) =>
                setTimeout(resolve, 1000 * (attempt + 1)),
              );
            }
          }
          if (lastError) throw lastError;
          setProgress(Math.round(((n + 1) / job.chunks) * 100));
        }
        await phoneRequest(
          connection.id,
          connection.token,
          `jobs/${job.id}/input/manifest`,
          {
            method: "PUT",
            body: await sealPhone(
              connection.secret,
              job.id,
              "input/manifest",
              new TextEncoder().encode(JSON.stringify(manifest)),
            ),
          },
        );
        await phoneRequest(
          connection.id,
          connection.token,
          `jobs/${job.id}/commit`,
          { method: "POST" },
        );
      }
      pending.current = null;
      localStorage.removeItem(`${STORAGE}.pending`);
      setFiles([]);
      setTransferLabel(
        "Transfer complete. Your computer will create one edit from these assets.",
      );
      setProgress(100);
      setJobs(
        (
          await (
            await phoneRequest(connection.id, connection.token, "jobs")
          ).json()
        ).jobs,
      );
    } catch (e) {
      if (e instanceof PhoneRequestError && [401, 410].includes(e.status)) {
        pending.current = null;
        localStorage.removeItem(`${STORAGE}.pending`);
      }
      setError(
        e instanceof Error
          ? e.message
          : "Upload failed. Select the same file and try again.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function select(selected: File[]) {
    if (!selected.length) return;
    const next = [...files];
    for (const file of selected) {
      if (
        !next.some(
          (f) =>
            f.name === file.name &&
            f.size === file.size &&
            f.lastModified === file.lastModified,
        )
      )
        next.push(file);
    }
    try {
      for (const f of next)
        phoneAssetKind(f.name.split(".").pop()?.toLowerCase() || "");
      if (
        next.length > PHONE_MAX_ASSETS ||
        next.some((f) => !f.size) ||
        next.reduce((sum, f) => sum + f.size, 0) > PHONE_MAX_BYTES
      )
        throw new Error(
          "Choose up to 50 non-empty files, totaling no more than 1 GB.",
        );
      setFiles(next);
      setError("");
      if (auto) void send(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cannot add these files.");
    }
  }

  async function openResult(job: PhoneJob) {
    if (!connection || working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const link = await createPhoneResultLink(
        connection,
        job.id,
        location.origin,
      );
      location.assign(link);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not open the private video link.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function disconnect() {
    if (!connection || working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await phoneRequest(connection.id, connection.token, "revoke", {
        method: "POST",
      });
      localStorage.removeItem(STORAGE);
      localStorage.removeItem(`${STORAGE}.pending`);
      sessionStorage.removeItem(`${STORAGE}.pairing`);
      setConnection(null);
      setJobs([]);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not remove the connection.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="min-h-dvh bg-background px-5 py-8 text-foreground">
      <div className="mx-auto max-w-lg space-y-7">
        <Link
          href="/"
          className="font-display text-2xl font-extrabold tracking-tight"
        >
          agent<span className="text-brand">cut</span>
        </Link>
        <div>
          <p className="mb-2 text-sm text-muted-foreground">
            Capture on your phone. Create on your computer.
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">
            Bring all your ideas together.
          </h1>
        </div>

        {!PHONE_API ? (
          <p role="status">Phone transfer is not configured on this site.</p>
        ) : pairing ? (
          <section className="space-y-4 rounded-xl border p-5">
            <h2 className="text-lg font-semibold">Connect this phone</h2>
            <p className="text-sm text-muted-foreground">
              This phone will be able to send assets and edit requests to your
              computer. You can remove the connection at any time.
            </p>
            <Button onClick={() => void pair()} disabled={busy}>
              Connect phone
            </Button>
          </section>
        ) : !connection ? (
          <section className="rounded-xl border p-5">
            <Smartphone className="mb-3 size-6 text-muted-foreground" />
            <h2 className="font-semibold">Connect your computer first</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Open Agentcut on your computer, choose Connect phone, and scan the
              QR code. If it already shows a pairing, choose Reconnect phone to
              get a fresh code. Use the same browser on your phone each time;
              private browsing does not keep your connection.
            </p>
          </section>
        ) : (
          <>
            <section className="space-y-5 rounded-xl border bg-card p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-semibold">Send assets</h2>
                <Button variant="link" size="xs"
                  className="h-auto p-0 font-normal text-sm text-muted-foreground underline"
                  disabled={busy}
                  onClick={() => void disconnect()}
                >
                  Disconnect
                </Button>
              </div>
              <div
                role="status"
                className="rounded-lg border bg-muted/30 p-3 text-sm"
              >
                <p className="font-medium">
                  {!presence
                    ? "Checking computer..."
                    : presence.online
                      ? "Computer online"
                      : "Computer offline or checking in"}
                </p>
                <p className="mt-1 text-muted-foreground">
                  Videos, images, and audio travel together into one project.
                  Keep the helper running to receive and edit.
                </p>
              </div>
              <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
                <p className="font-medium">
                  Record at 1080p for faster uploads and editing
                </p>
                <p className="text-muted-foreground">
                  1080p is a good choice for social videos. Before recording,
                  check that your phone camera is set to 1080p (Full HD), not
                  4K. The output size above does not change your camera settings
                  or reduce the original upload size.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Label
                  className={`leading-normal select-auto block text-base cursor-pointer rounded-lg border bg-primary px-3 py-4 text-center font-medium text-primary-foreground ${busy ? "pointer-events-none opacity-50" : ""}`}
                >
                  <Video className="mx-auto mb-2 size-5" />
                  Record video
                  <Input
                    aria-label="Record video"
                    type="file"
                    accept="video/*"
                    capture="environment"
                    className="sr-only size-px min-w-0 border-0 p-0 shadow-none"
                    disabled={busy}
                    onChange={(e) => {
                      select(Array.from(e.target.files || []));
                      e.target.value = "";
                    }}
                  />
                </Label>
                <Label
                  className={`leading-normal select-auto block text-base cursor-pointer rounded-lg border px-3 py-4 text-center font-medium ${busy ? "pointer-events-none opacity-50" : ""}`}
                >
                  <Images className="mx-auto mb-2 size-5" />
                  Choose assets
                  <Input
                    aria-label="Choose assets"
                    type="file"
                    multiple
                    accept="video/*,image/*,audio/*,.m4a,.flac"
                    className="sr-only size-px min-w-0 border-0 p-0 shadow-none"
                    disabled={busy}
                    onChange={(e) => {
                      select(Array.from(e.target.files || []));
                      e.target.value = "";
                    }}
                  />
                </Label>
              </div>
              {files.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium">
                      {files.length} assets /{" "}
                      {(
                        files.reduce((sum, f) => sum + f.size, 0) /
                        1024 /
                        1024
                      ).toFixed(1)}{" "}
                      MB
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setFiles([])}
                    >
                      Clear
                    </Button>
                  </div>
                  <ScrollArea type="auto" viewportClassName="max-h-64 [&>div]:!block">
                    <ul className="space-y-2">
                      {files.map((file, index) => (
                        <li
                          key={`${file.name}-${file.lastModified}-${index}`}
                          className="flex items-center gap-3 rounded-lg border p-3"
                        >
                          <span className="rounded bg-muted px-2 py-1 text-xs uppercase">
                            {file.name.split(".").pop()}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">
                              {file.name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {(file.size / 1024 / 1024).toFixed(1)} MB
                            </p>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Remove ${file.name}`}
                            disabled={busy}
                            onClick={() =>
                              setFiles(files.filter((_, i) => i !== index))
                            }
                          >
                            Remove
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </ScrollArea>
                  <p className="text-xs text-muted-foreground">
                    Choose more assets to add to this batch.
                  </p>
                </div>
              )}
              <fieldset
                disabled={busy}
                aria-labelledby="phone-editing-heading"
                className="min-w-0 space-y-4 rounded-xl border bg-card p-5"
              >
                <h2 id="phone-editing-heading" className="font-semibold">
                  Editing choices
                </h2>
                <div className="grid gap-3 sm:grid-cols-3">
                  {(
                    [
                      [
                        "mode",
                        "Editing mode",
                        [
                          ["social", "Social video"],
                          ["cleanup", "Light cleanup"],
                        ],
                      ],
                      [
                        "style",
                        "Visual style",
                        [
                          ["automatic", "Automatic"],
                          ["clean", "Clean"],
                          ["bold", "Bold"],
                        ],
                      ],
                      [
                        "resolution",
                        "Output size",
                        [
                          ["1080p", "1080p"],
                          ["720p", "720p"],
                          ["project", "Project size"],
                        ],
                      ],
                    ] as const
                  ).map(([key, label, options]) => (
                    <Label key={key} className="leading-normal select-auto font-normal block space-y-2 text-sm">
                      <span className="block font-medium">{label}</span>
                      <ChoiceSelect
                        value={editing[key]}
                        className="w-full rounded-lg border bg-background p-2"
                        onValueChange={(value) => {
                          const next = validatePhoneEditing({
                            ...editing,
                            [key]: value,
                          });
                          setEditing(next);
                          localStorage.setItem(
                            `${STORAGE}.editing`,
                            JSON.stringify(next),
                          );
                        }}
                      >
                        {options.map(([value, name]) => (
                          <option key={value} value={value}>
                            {name}
                          </option>
                        ))}
                      </ChoiceSelect>
                    </Label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {editing.mode === "social"
                    ? "A clear opening, natural cuts, readable captions, and useful graphics."
                    : "Remove clear mistakes and long gaps. Keep the original look and order."}{" "}
                  Your instructions take priority over mode and style. Output
                  uses the size selected here, with high quality and no
                  enlargement.
                </p>
                <p className="text-xs text-muted-foreground">
                  Saved on this phone for new uploads. A retry keeps the
                  original upload settings. Requires the updated computer
                  helper.
                </p>
              </fieldset>
              <Label className="leading-normal select-auto block space-y-2 text-sm font-medium">
                <span>
                  Edit instructions{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </span>
                <Textarea
                  value={prompt}
                  maxLength={6000}
                  disabled={busy}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    localStorage.setItem(`${STORAGE}.prompt`, e.target.value);
                  }}
                  rows={4}
                  className="field-sizing-fixed resize-y rounded-lg bg-background p-3 text-base font-normal md:text-base"
                  placeholder="Make a 30-second vertical video with captions."
                />
              </Label>
              <p className="text-xs text-muted-foreground">
                With no instructions, Agentcut uses your editing choices above
                and keeps the original video shape.
              </p>
              <Label className="leading-normal select-auto font-normal flex items-start gap-3 text-sm">
                <Checkbox
                  checked={auto}
                  disabled={busy}
                  className="mt-1"
                  onCheckedChange={(checked) => {
                    setAuto(checked === true);
                    localStorage.setItem(
                      `${STORAGE}.auto`,
                      String(checked === true),
                    );
                  }}
                />
                <span>
                  Send this batch automatically after choosing files or
                  recording a video. Use the instructions above.
                </span>
              </Label>
              <Button
                className="w-full"
                disabled={!files.length || busy}
                onClick={() => void send(files)}
              >
                <Upload className="size-4" />
                {busy
                  ? "Transfer in progress..."
                  : `Send ${files.length || ""} ${files.length === 1 ? "asset" : "assets"} and edit`}
              </Button>
              {!busy && transferLabel.startsWith("Transfer complete") && (
                <p role="status" className="rounded-lg bg-muted p-3 text-sm">
                  {transferLabel}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Up to 50 files and 1 GB per batch. Keep this page open during
                transfer. Your computer can receive the assets when it
                reconnects, for up to 3 days.
              </p>
            </section>
            {busy ? (
              <div role="status" className="space-y-2">
                <p className="text-sm">
                  {transferLabel} / {progress}%
                </p>
                <Progress
                  className="w-full"
                  value={progress}
                  max={100}
                  aria-label="Transfer progress"
                />
              </div>
            ) : null}
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">Transfers &amp; results</h2>
              {jobs.length ? (
                [...jobs].reverse().map((job) => (
                  <article key={job.id} className="rounded-lg border p-4">
                    <p className="text-sm font-medium">
                      {job.resultDeleted
                        ? "Online video deleted"
                        : LABELS[job.stage]}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {new Date(job.created).toLocaleString()} / Expires{" "}
                      {new Date(job.created + PHONE_TTL).toLocaleDateString()}
                    </p>
                    {job.stage === "uploading" ? (
                      <p className="mt-2 text-sm">
                        Choose the same files in the same order to resume this
                        upload.
                      </p>
                    ) : null}
                    {job.stage === "done" && !job.resultDeleted ? (
                      <Button
                        variant="outline"
                        className="mt-3"
                        disabled={busy}
                        onClick={() => void openResult(job)}
                      >
                        Open video
                      </Button>
                    ) : null}
                  </article>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  Your videos will appear here after you send them.
                </p>
              )}
            </section>
          </>
        )}
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        ) : null}
      </div>
    </main>
  );
}
