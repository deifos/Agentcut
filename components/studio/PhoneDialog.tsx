"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import {
  Smartphone,
  Wifi,
  RefreshCw,
  Copy,
  Check,
  ImageIcon,
  Music2,
  Video,
} from "lucide-react";
import { ToolMenuItem } from "./ToolMenuItem";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogScrollArea,
} from "@/components/ui/dialog";
import type { StudioBridge } from "@/lib/studio/bridge";
import { PHONE_API } from "@/lib/studio/phone";
import { phonePageOrigin } from "@/lib/studio/phone-link";

interface PhoneStatus {
  state?:
    | "checking"
    | "pairing"
    | "online"
    | "offline"
    | "unreachable"
    | "unknown";
  error?: string;
  connected: boolean;
  paired?: boolean;
  name?: string;
  expires?: number;
  pairing?: { id: string; invite: string; secret: string } | null;
}
export function PhoneDialog({
  getBridge,
  supported,
}: {
  getBridge(): StudioBridge | null;
  supported: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [qr, setQr] = useState<{ link: string; data: string } | null>(null);
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!open || !supported || busy) return;
    let disposed = false;
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const bridge = getBridge();
        if (!bridge)
          throw new Error("Start the helper to check your phone connection.");
        const data = await bridge.request<PhoneStatus>(
          "studio.phone.status",
          {},
        );
        if (!disposed && data) {
          setStatus(data);
          setStatusError("");
        }
      } catch (e) {
        if (!disposed) {
          setStatus(null);
          setStatusError(
            e instanceof Error
              ? e.message
              : "Could not read the phone connection.",
          );
        }
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [open, supported, getBridge, busy]);
  const id = status?.pairing?.id,
    invite = status?.pairing?.invite,
    secret = status?.pairing?.secret;
  let link = "",
    linkError = "";
  if (id && invite && secret && open && typeof location !== "undefined") {
    try {
      link = `${phonePageOrigin(location.origin, PHONE_API, process.env.NEXT_PUBLIC_APP_URL)}/phone#${new URLSearchParams({ id, invite, key: secret })}`;
    } catch (e) {
      linkError =
        e instanceof Error ? e.message : "Could not create the phone link.";
    }
  }
  useEffect(() => {
    if (!link) return;
    let disposed = false;
    void import("qrcode")
      .then((q) =>
        q.toDataURL(link, {
          width: 280,
          margin: 2,
          errorCorrectionLevel: "M",
        }),
      )
      .then((data) => {
        if (!disposed) setQr({ link, data });
      })
      .catch(() => {
        if (!disposed)
          setError("Could not create the QR code. Use the connection link.");
      });
    return () => {
      disposed = true;
    };
  }, [link]);
  async function action(method: string) {
    setBusy(true);
    setError("");
    try {
      const bridge = getBridge();
      if (!bridge) throw new Error("Start the helper first.");
      if (method === "reconnect") {
        await bridge.request("studio.phone.disconnect", {});
        setStatus({ connected: false });
        method = "studio.phone.connect";
      }
      setCopied(false);
      await bridge.request(method, { api: PHONE_API });
      setStatus(await bridge.request<PhoneStatus>("studio.phone.status", {}));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not change the connection.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!PHONE_API) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setStatus(null);
          setError("");
        }
      }}
    >
      <DialogTrigger asChild>
        <ToolMenuItem
          icon={Smartphone}
          label="Connect phone"
          description="Send videos, images, and audio to your studio."
        />
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 max-w-md">
        <DialogScrollArea viewportClassName="max-h-[90dvh]">
          <DialogHeader>
            <DialogTitle>Connect your phone</DialogTitle>
            <DialogDescription>
              Bring videos, images, and audio into one project. Your computer
              handles the edit.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2 rounded-xl border bg-muted/30 p-3 text-xs text-muted-foreground">
            <span className="flex items-center justify-center gap-2">
              <Video className="size-4" />
              Videos
            </span>
            <span className="flex items-center justify-center gap-2">
              <ImageIcon className="size-4" />
              Images
            </span>
            <span className="flex items-center justify-center gap-2">
              <Music2 className="size-4" />
              Audio
            </span>
          </div>
          {!supported ? (
            <p className="text-sm">
              Update the Agentcut helper to use phone transfers.
            </p>
          ) : status?.connected ? (
            <div className="space-y-4">
              {status.paired ? (
                <>
                  <div
                    className="space-y-1 rounded-xl border bg-muted/30 p-4"
                    role="status"
                  >
                    <p className="flex items-center gap-2 font-medium">
                      <Wifi className="size-4" />
                      {status.state === "online"
                        ? "Phone online"
                        : status.state === "unreachable"
                          ? "Connection needs attention"
                          : status.state === "checking"
                            ? "Checking connection…"
                            : status.state === "offline"
                              ? "Paired · phone offline"
                              : "Paired · live status unavailable"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Computer: {status.name}
                    </p>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Open Agentcut /phone in the same phone browser you used to
                    pair. Keep the helper running on this computer.
                  </p>
                  <div className="space-y-3 rounded-xl border p-4">
                    <p className="text-sm font-medium">
                      Phone asking you to connect again?
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      A saved pairing does not mean your phone is online.
                      Switching browsers or clearing browser data can remove its
                      key. Reconnect to replace the old pairing and get a fresh QR
                      code. Finish active transfers first.
                    </p>
                    <Button
                      disabled={busy}
                      onClick={() => void action("reconnect")}
                    >
                      <RefreshCw className="size-4" />
                      Reconnect phone
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm">
                    Scan this code with your phone camera. The link expires at{" "}
                    {status.expires
                      ? new Date(status.expires).toLocaleTimeString()
                      : "—"}
                    .
                  </p>
                  {/* The QR is generated locally. It contains the private connection key. */}
                  {qr?.link === link && link ? (
                    <Image
                      unoptimized
                      src={qr.data}
                      width={280}
                      height={280}
                      alt="Scan to connect your phone to this computer"
                      className="mx-auto rounded-lg"
                    />
                  ) : null}
                  <Button
                    variant="outline"
                    disabled={!link}
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(link)
                        .then(() => setCopied(true))
                        .catch(() =>
                          setError(
                            "Could not copy the link. Scan the QR code instead.",
                          ),
                        );
                    }}
                  >
                    {copied ? (
                      <Check className="size-4" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                    {copied ? "Link copied" : "Copy private connection link"}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Keep this link private. The connected phone can start edits
                    with your local agent. Remove an expired connection to create
                    a new code. Open the link in your regular phone browser, not
                    private browsing.
                  </p>
                </>
              )}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void action("studio.phone.disconnect")}
              >
                Remove connection
              </Button>
            </div>
          ) : (
            <Button
              disabled={busy || !status}
              onClick={() => void action("studio.phone.connect")}
            >
              {busy ? "Connecting…" : "Connect a phone"}
            </Button>
          )}
          {!status && !error && !statusError && supported && (
            <p role="status" className="text-sm text-muted-foreground">
              Checking the helper connection...
            </p>
          )}
          {status?.error && (
            <p role="status" className="text-sm text-muted-foreground">
              {status.error}
            </p>
          )}
          {error || statusError || linkError ? (
            <p role="alert" className="text-sm text-destructive">
              {error || statusError || linkError}
            </p>
          ) : null}
        </DialogScrollArea>
      </DialogContent>
    </Dialog>
  );
}
