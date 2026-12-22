import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AgentModelPicker } from "@/components/studio/AgentModelPicker";
import { effortsFor, pickEffort, pickModel } from "@/lib/studio/agents";
import type { AgentInfo } from "@/lib/studio/types";

const base = { found: true, path: "x", installUrl: "", loginCommand: "" };
const agents: AgentInfo[] = [
  { ...base, id: "claude", name: "Claude", product: "Claude Code", version: "2.1.0", efforts: ["low", "medium", "high", "xhigh", "max"],
    models: [["opus", "Opus (latest)"], ["sonnet", "Sonnet (latest)"], ["claude-opus-5-6", "Opus 5.6"], ["claude-opus-5-5", "Opus 5.5"], ["claude-sonnet-5-5", "Sonnet 5.5"]].map(([key, label]) => ({ id: key, label })) },
  { ...base, id: "codex", name: "Codex", product: "Codex CLI", version: "0.178.0", defaultModel: "gpt-a", efforts: ["low", "high"], defaultEffort: "low",
    models: [{ id: "gpt-a", label: "GPT A", efforts: ["low", "high"] }, { id: "gpt-b", label: "GPT B", efforts: ["low"] },
      ...Array.from({ length: 14 }, (_, i) => ({ id: `gpt-more-${i}`, label: `GPT more ${i}`, efforts: ["low", "medium", "high", "xhigh", "max"] }))] },
];

function Page() {
  const [id, setId] = useState("claude");
  const [models, setModels] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const agent = agents.find((item) => item.id === id)!;
  const model = pickModel(agent, models);
  const effort = pickEffort(agent, model, choices);
  Object.assign(window, { picked: { id, model, effort } });
  return (
    <div className="dark min-h-screen bg-background p-6 pt-96 text-foreground">
      <AgentModelPicker agent={agent} agents={agents} onAgentChange={setId} model={model}
        onModelChange={(key, value) => setModels((all) => ({ ...all, [key]: value ?? "" }))}
        efforts={effortsFor(agent, model)} effort={effort}
        onEffortChange={(key, value) => setChoices((all) => ({ ...all, [key]: value ?? "" }))} />
    </div>
  );
}
// The studio's own shortcuts (StudioApp) take Space from anything that isn't a text field.
const shortcuts: string[] = [];
Object.assign(window, { shortcuts });
window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement) return;
  shortcuts.push(event.key);
  if (event.key === " ") event.preventDefault();
});
document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(<Page />);
