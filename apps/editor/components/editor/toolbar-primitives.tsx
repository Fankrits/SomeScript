"use client";

import type { LucideIcon } from "lucide-react";
import { createContext, forwardRef, memo, useContext, type ButtonHTMLAttributes } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const ToolbarContext = createContext({ tooltipsEnabled: true });

export const ToolDivider = () => <div className="w-px h-4 bg-border/60 mx-1 shrink-0" />;

export interface ToolButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  active?: boolean;
}

/**
 * Single icon button shared by source and visual toolbars. Supports ref and
 * extra props so it composes cleanly inside Radix `asChild` triggers.
 */
export const ToolButton = memo(
  forwardRef<HTMLButtonElement, ToolButtonProps>(
    (
      { icon: Icon, label, shortcut, disabled, active, className, type = "button", ...props },
      ref,
    ) => {
      const { tooltipsEnabled } = useContext(ToolbarContext);
      const button = (
        <button
          ref={ref}
          type={type}
          disabled={disabled}
          aria-label={label}
          aria-pressed={active}
          className={cn(
            "p-1.5 rounded-md transition-colors shrink-0 cursor-pointer",
            active
              ? "bg-primary/15 text-primary"
              : disabled
                ? "text-muted-foreground/30 cursor-not-allowed"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50 data-[state=open]:bg-muted data-[state=open]:text-foreground",
            className,
          )}
          {...props}
        >
          <Icon className="size-3.5" />
        </button>
      );
      if (!tooltipsEnabled) return button;
      return (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent side="bottom" align="center" className="text-xs">
            {shortcut ? `${label} (${shortcut})` : label}
          </TooltipContent>
        </Tooltip>
      );
    },
  ),
);
ToolButton.displayName = "ToolButton";
