"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupRow } from "@/components/ui/radio-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { effortLabel, searchModels } from "@/lib/studio/agents";
import type { AgentInfo } from "@/lib/studio/types";

/** The value of a list's "Default" row (no model id or thinking level starts with a dash). */
const DEFAULT = "-default";

function Option({ value, label }: { value: string; label: string }) {
  return (
    <RadioGroupRow value={value}>
      <span className="min-w-0 truncate" title={label}>{label}</span>
    </RadioGroupRow>
  );
}

/** A column's list. Its scrollbar stays visible while there is more to see. */
function Scroll({ children }: { children: ReactNode }) {
  return (
    // Radix lays the content out as a table, which would stop long names from truncating.
    <ScrollArea type="auto" className="min-h-0 flex-1" viewportClassName="overscroll-contain [&>div]:!block">
      {children}
    </ScrollArea>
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
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={`Agent, model and thinking level: ${agent?.name ?? "Agent"}, ${summary}`}
          // Space opens the picker here; the studio's shortcut would play the video instead.
          onKeyDown={(event) => { if (event.key === " ") event.stopPropagation(); }}
          className="min-w-0 shrink gap-1.5 font-normal"
        >
          <span className="font-bold">{agent?.name ?? "Agent"}</span>
          <span className="truncate text-muted-foreground">{summary}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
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
        className="flex h-80 max-h-(--radix-popover-content-available-height) w-[min(32rem,calc(100vw-1.5rem))] gap-0 overflow-hidden rounded-xl p-0"
      >
        {agents.length > 1 ? (
          <div className="flex w-18 shrink-0 flex-col border-r sm:w-24">
            <Scroll>
              <RadioGroup
                aria-label="Agent"
                value={agent?.id ?? ""}
                onValueChange={(id) => { setQuery(""); onAgentChange(id); }}
                className="gap-1 p-2"
              >
                {agents.map((option) => (
                  <RadioGroupRow key={option.id} value={option.id} disabled={!option.found} check={false} className="flex-col items-start gap-0">
                    <span>{option.name}</span>
                    <span className="text-[10px] font-normal text-muted-foreground">
                      {option.found ? option.version : "not installed"}
                    </span>
                  </RadioGroupRow>
                ))}
              </RadioGroup>
            </Scroll>
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <InputGroup className="shrink-0 rounded-none border-0 border-b shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-0 dark:bg-transparent">
            <InputGroupAddon>
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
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
              className="text-xs md:text-xs"
            />
          </InputGroup>
          <Scroll>
            <RadioGroup
              ref={modelList}
              aria-label="Model"
              value={model ?? DEFAULT}
              onValueChange={(id) => { if (agent) onModelChange(agent.id, id === DEFAULT ? null : id); }}
              className="gap-0.5 p-2"
            >
              {query.trim() ? null : <Option value={DEFAULT} label={defaultModel} />}
              {shown.map((item) => <Option key={item.id} value={item.id} label={item.label} />)}
              {shown.length === 0 && query.trim() ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">No model matches “{query.trim()}”.</p>
              ) : null}
            </RadioGroup>
          </Scroll>
        </div>
        {showEfforts && agent ? (
          <div className="flex w-28 shrink-0 flex-col border-l sm:w-40">
            <Label className="h-9 shrink-0 border-b px-4 text-xs font-normal text-muted-foreground" title="Higher is slower and uses more of your plan.">
              Thinking
            </Label>
            <Scroll>
              <RadioGroup
                aria-label="Thinking level"
                value={effort ?? DEFAULT}
                onValueChange={(value) => onEffortChange(agent.id, value === DEFAULT ? null : value)}
                className="gap-0.5 p-2"
              >
                <Option value={DEFAULT} label={defaultEffort} />
                {efforts.map((level) => <Option key={level} value={level} label={effortLabel(level)} />)}
              </RadioGroup>
            </Scroll>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
