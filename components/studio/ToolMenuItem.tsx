import { ChevronRight, type LucideIcon } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ToolMenuLabelProps = {
  icon: LucideIcon;
  label: string;
  description: string;
};

export function ToolMenuLabel({ icon: Icon, label, description }: ToolMenuLabelProps) {
  return (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-muted/40 text-muted-foreground transition-colors group-hover:text-foreground">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-sm font-medium leading-5">{label}</span>
        <span className="mt-0.5 block text-xs font-normal leading-5 text-muted-foreground">{description}</span>
      </span>
    </>
  );
}

export function ToolMenuItem({ icon, label, description, className, ...props }: ToolMenuLabelProps & ButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn("group h-auto w-full justify-start gap-3 whitespace-normal rounded-xl px-3 py-3", className)}
      {...props}
    >
      <ToolMenuLabel icon={icon} label={label} description={description} />
      <ChevronRight className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </Button>
  );
}
