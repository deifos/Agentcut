"use client";

import Image from "next/image";
import { createContext, useContext, useEffect, useState } from "react";
import { Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import type { StudioBridge } from "@/lib/studio/bridge";
import { IN_DESKTOP_APP } from "@/lib/studio/commands";
import { StudioAgentContext } from "./StudioAgent";
import { ToolMenuItem } from "./ToolMenuItem";

export const RolinoContext = createContext<((slug: string, path: string) => void) | null>(null);

export function RolinoButton({ onClick, disabled, compact }: { onClick(): void; disabled?: boolean; compact?: boolean }) {
  return (
    <Button type="button" size="sm" variant={compact ? "ghost" : "outline"} disabled={disabled} onClick={onClick}
      className={compact ? "w-full gap-1.5 text-xs" : "gap-1 rounded-full border-transparent bg-[#e6eb00] pl-1 font-bold text-[#161a23] hover:bg-[#d8df00] hover:text-[#161a23] dark:bg-[#ffd43b] dark:hover:bg-[#ffdf70]"}>
      <Image src="/rolino-megaphone.png" width={30} height={30} alt="" className="size-7 object-contain" />
      Post with Rolino
    </Button>
  );
}

export function RenderPostButton({ slug, path }: { slug: string; path: string }) {
  const post = useContext(RolinoContext);
  return post ? <RolinoButton compact onClick={() => post(slug, path)} /> : null;
}

type Server = { name: string; enabled: boolean; blocked?: boolean };
type AccessProps = { getBridge(): StudioBridge | null; supported: boolean };

export function McpTools({ onClick, disabled }: { onClick(): void; disabled: boolean }) {
  return <ToolMenuItem icon={Plug} label="MCP servers" description="Choose which tools your agent can use." disabled={disabled} onClick={onClick} />;
}

export function McpDialog({ getBridge, supported, project, paths, onClose, onRender, onDraft, canRender, rendering }: AccessProps & {
  project?: string;
  paths: string[];
  onClose(): void;
  onRender(): void;
  onDraft(path: string): void;
  canRender: boolean;
  rendering: boolean;
}) {
  const agent = useContext(StudioAgentContext);
  const agentId = agent?.found ? agent.id : undefined;
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const post = Boolean(project);
  const [path, setChoice] = useState<string | undefined>(paths[0]);
  // An export may finish while this window is open. Keep an existing choice pinned.
  if (!path && paths[0]) setChoice(paths[0]);
  const missing = Boolean(path && !paths.includes(path));
  const visible = servers?.filter(s => !post || s.name === "rolino");
  useEffect(() => {
    const bridge = getBridge();
    if (!bridge || !agentId || !supported) return;
    let active = true;
    bridge.request<Server[]>("studio.mcp.list", { agent: agentId }).then(
      data => { if (active) setServers(data); },
      reason => { if (active) setError(reason.message); },
    );
    return () => { active = false; };
  }, [agentId, getBridge, supported]);

  async function save(name: string, enabled: boolean) {
    setError("");
    setSaving(true);
    try {
      const bridge = getBridge();
      if (!bridge) throw new Error("Reconnect to the studio.");
      setServers(await bridge.request<Server[]>("studio.mcp.set", { agent: agent?.id, name, enabled }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save access.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          {post && <Image src="/rolino-megaphone.png" alt="" width={80} height={80} className="size-20 object-contain" />}
          <DialogTitle>{post ? "Post to social with Rolino" : "MCP servers"}</DialogTitle>
          <DialogDescription>
            {!post ? `External MCP servers are off by default for ${agent?.product ?? "your agent"}. Changes apply from the next message in this workspace.`
              : path ? "Choose a video for your chat prompt. You can edit the prompt before you send it. Rolino handles post approval."
              : rendering ? "A render is in progress. Open Export to check it."
              : "This video has no render yet. Choose a format in Export to render an MP4 for Rolino. Nothing will be posted automatically."}
          </DialogDescription>
        </DialogHeader>
        {post && path && (
          <label className="grid min-w-0 gap-2 text-sm font-medium">Rendered video · {project}
            <select className="w-full rounded-md border bg-background p-2 text-xs" value={path} onChange={e => setChoice(e.target.value)}>
              {missing && <option value={path} disabled>Video no longer available</option>}
              {paths.map(p => <option key={p} value={p}>{p.replace(/^renders\//, "")}</option>)}
            </select>
          </label>
        )}
        {!supported ? <p className="text-sm">{IN_DESKTOP_APP ? "Update the Windows app" : "Update the Agentcut helper"} to manage MCP access.</p>
          : !agent?.found ? <p className="text-sm">Connect your chat agent first.</p>
          : !visible ? !error && <p role="status">Checking MCP settings…</p>
          : !visible.length ? <p className="text-sm">{post ? "Add the Rolino MCP server as “rolino”" : "Add an MCP server"} in {agent.product}, then open this window again.</p>
          : <div className="space-y-2">
              <p className="text-xs leading-5 text-muted-foreground">An enabled server lets {agent.name} use all its tools across this workspace without asking in Agentcut. Only enable servers you trust.</p>
              <div className="divide-y rounded-lg border">
                {visible.map(server => (
                  <label key={server.name} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium">
                    <span className="min-w-0 break-all">{server.name === "rolino" ? "Rolino" : server.name}{server.blocked && " (workspace conflict)"}</span>
                    <Switch checked={server.enabled} disabled={saving || server.blocked} onCheckedChange={enabled => void save(server.name, enabled)} />
                  </label>
                ))}
              </div>
            </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {post && path && !visible?.[0]?.enabled && <p className="text-xs text-muted-foreground">You can prepare a prompt now. Enable Rolino before you send it.</p>}
        {post && (path ?
          <Button disabled={saving || missing} onClick={() => onDraft(path)}>Add prompt to chat</Button> :
          <Button disabled={!canRender && !rendering} onClick={onRender}>{rendering ? "View export" : "Choose format and render"}</Button>)}
      </DialogContent>
    </Dialog>
  );
}
