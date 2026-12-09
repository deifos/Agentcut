"use client";

import { Children, isValidElement, type ReactNode, type ComponentProps } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const EMPTY = "__agentcut_empty_choice__";

/** Compact shadcn select supporting declarative option and optgroup children. */
export function ChoiceSelect({ value, onValueChange, children, disabled, className, ...trigger }: Omit<ComponentProps<typeof SelectTrigger>, "onChange" | "value" | "children"> & {
  value: string;
  onValueChange(value: string): void;
  children: ReactNode;
}) {
  function choices(nodes: ReactNode): ReactNode {
    return Children.map(nodes, (node) => {
      if (!isValidElement<{ value?: string; label?: string; disabled?: boolean; children?: ReactNode }>(node)) return null;
      if (node.type === "optgroup") return <SelectGroup><SelectLabel>{node.props.label}</SelectLabel>{choices(node.props.children)}</SelectGroup>;
      if (node.type !== "option") return choices(node.props.children);
      return <SelectItem value={node.props.value || EMPTY} disabled={node.props.disabled}>{node.props.children}</SelectItem>;
    });
  }
  return (
    <Select value={value || EMPTY} onValueChange={(next) => onValueChange(next === EMPTY ? "" : next)} disabled={disabled}>
      <SelectTrigger className={cn("w-full", className)} {...trigger}><SelectValue placeholder="Choose…" /></SelectTrigger>
      <SelectContent position="popper">{choices(children)}</SelectContent>
    </Select>
  );
}
