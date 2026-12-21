"use client";

import { useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { effortLabel, searchModels } from "@/lib/studio/agents";
import type { AgentInfo } from "@/lib/studio/types";
import { cn } from "@/lib/utils";

/** The value of a list's "Default" row (no model id or thinking level starts with a dash). */
const DEFAULT = "-default";

const ROW =
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-muted data-[state=checked]:font-semibold";

function Option({ value, label }: { value: string; label: string }) {
  return (
    <RadioGroup.Item value={value} className={ROW}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <RadioGroup.Indicator>
        <Check className="size-3.5 text-brand" />
      </RadioGroup.Indicator>
    </RadioGroup.Item>
  );
}

/**
 * Who answers the next message: one button that opens the agents, the chosen agent's models and that
 * model's thinking levels side by side.
 */
export function AgentModelPicker({
  agent,
  agents,
  onAgentChange,
  model,
  onModelChange,
  efforts,
  effort,
  onEffortChange,
}: {
  agent: AgentInfo | null;
  agents: AgentInfo[];
  onAgentChange(id: string): void;
  /** The model picked for the agent (null: its default). */
  model: string | null;
  onModelChange(agentId: string, model: string | null): void;
  /** Thinking levels the agent takes with this model. */
  efforts: string[];
  effort: string | null;
  onEffortChange(agentId: string, effort: string | null): void;
}) {
  const [query, setQuery] = useState("");
  const modelList = useRef<HTMLDivElement>(null);
  const models = agent?.found ? (agent.models ?? []) : [];
  const labelOf = (id: string) => models.find((item) => item.id === id)?.label ?? id;
  const defaultModel = agent?.defaultModel ? `Default (${labelOf(agent.defaultModel)})` : "Default";
  const defaultEffort =
    agent?.defaultEffort && efforts.includes(agent.defaultEffort)
      ? `Default (${effortLabel(agent.defaultEffort)})`
      : "Default";
  const shown = searchModels(models, query);
  const summary = !agent?.found
    ? "not installed"
    : [model ? labelOf(model) : agent.defaultModel ? labelOf(agent.defaultModel) : "Default model", effort ? effortLabel(effort) : null]
        .filter(Boolean)
        .join(" · ");
  const showEfforts = Boolean(agent?.found && efforts.length);

  return (
    <Popover onOpenChange={(open) => { if (open) setQuery(""); }}>
      <PopoverTrigger
        aria-label={`Agent, model and thinking level: ${agent?.name ?? "Agent"}, ${summary}`}
        // Space opens the picker here; the studio's shortcut would play the video instead.
        onKeyDown={(event) => { if (event.key === " ") event.stopPropagation(); }}
        className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-muted"
      >
        <span className="font-bold">{agent?.name ?? "Agent"}</span>
        <span className="truncate text-muted-foreground">{summary}</span>
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label="Agent, model and thinking level"
        // The keys work the picker, not the studio's shortcuts (play, seek, split, delete).
        onKeyDown={(event) => {
          event.stopPropagation();
          // Radios only take Space by themselves.
          if (event.key === "Enter" && event.target instanceof HTMLElement) event.target.closest<HTMLElement>("[role=radio]")?.click();
        }}
        className="flex h-80 max-h-(--radix-popover-content-available-height) w-[min(30rem,calc(100vw-1.5rem))] gap-0 overflow-hidden rounded-xl p-0"
      >
        {agents.length > 1 ? (
          <RadioGroup.Root
            aria-label="Agent"
            value={agent?.id ?? ""}
            onValueChange={(id) => { setQuery(""); onAgentChange(id); }}
            className="flex w-18 shrink-0 flex-col gap-1 sm:w-24 overflow-y-auto border-r p-2"
          >
            {agents.map((option) => (
              <RadioGroup.Item key={option.id} value={option.id} disabled={!option.found} className={cn(ROW, "flex-col items-start gap-0")}>
                <span>{option.name}</span>
                <span className="text-[10px] font-normal text-muted-foreground">
                  {option.found ? option.version : "not installed"}
                </span>
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <label className="flex items-center gap-2 border-b px-3 py-2.5">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  // The arrows pick as they move: start from the current choice.
                  const list = modelList.current;
                  (list?.querySelector<HTMLElement>("[role=radio][data-state=checked]") ?? list?.querySelector<HTMLElement>("[role=radio]"))?.focus();
                } else if (event.key === "Enter" && query.trim() && shown[0] && agent && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  onModelChange(agent.id, shown[0].id);
                }
              }}
              placeholder="Search models…"
              aria-label="Search models"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
          </label>
          <RadioGroup.Root
            ref={modelList}
            aria-label="Model"
            value={model ?? DEFAULT}
            onValueChange={(id) => { if (agent) onModelChange(agent.id, id === DEFAULT ? null : id); }}
            className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
          >
            {query.trim() ? null : <Option value={DEFAULT} label={defaultModel} />}
            {shown.map((item) => <Option key={item.id} value={item.id} label={item.label} />)}
            {shown.length === 0 && query.trim() ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">No model matches “{query.trim()}”.</p>
            ) : null}
          </RadioGroup.Root>
        </div>
        {showEfforts && agent ? (
          <div className="flex w-28 shrink-0 flex-col border-l sm:w-32">
            <p className="border-b px-4 py-2.5 text-xs text-muted-foreground" title="Higher is slower and uses more of your plan.">
              Thinking
            </p>
            <RadioGroup.Root
              aria-label="Thinking level"
              value={effort ?? DEFAULT}
              onValueChange={(value) => onEffortChange(agent.id, value === DEFAULT ? null : value)}
              className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
            >
              <Option value={DEFAULT} label={defaultEffort} />
              {efforts.map((level) => <Option key={level} value={level} label={effortLabel(level)} />)}
            </RadioGroup.Root>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
