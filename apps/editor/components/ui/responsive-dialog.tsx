"use client";

// Adapted from https://diceui.com/r/new-york-v4/responsive-dialog.json (@diceui/responsive-dialog):
// uses this repo's dialog/drawer/cn; drops the `cn` and `@base-ui/utils` packages
// (the root is always controlled or uncontrolled by Radix/vaul themselves).
import * as React from "react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";

const IsMobileContext = React.createContext<boolean | null>(null);

function useIsMobileContext() {
  const isMobile = React.useContext(IsMobileContext);
  if (isMobile === null)
    throw new Error("`ResponsiveDialog*` must be used within `ResponsiveDialog`");
  return isMobile;
}

function useIsBelowBreakpoint(breakpoint: number) {
  const subscribe = React.useCallback(
    (onStoreChange: () => void) => {
      const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
      mql.addEventListener("change", onStoreChange);
      return () => mql.removeEventListener("change", onStoreChange);
    },
    [breakpoint],
  );
  const getSnapshot = React.useCallback(() => window.innerWidth < breakpoint, [breakpoint]);
  return React.useSyncExternalStore(subscribe, getSnapshot, () => false);
}

function ResponsiveDialog({
  breakpoint = 768,
  ...props
}: React.ComponentProps<typeof Dialog> & { breakpoint?: number }) {
  const isMobile = useIsBelowBreakpoint(breakpoint);
  return (
    <IsMobileContext.Provider value={isMobile}>
      {isMobile ? <Drawer {...props} /> : <Dialog {...props} />}
    </IsMobileContext.Provider>
  );
}

function ResponsiveDialogTrigger(props: React.ComponentProps<typeof DialogTrigger>) {
  return useIsMobileContext() ? <DrawerTrigger {...props} /> : <DialogTrigger {...props} />;
}

function ResponsiveDialogClose(props: React.ComponentProps<typeof DialogClose>) {
  return useIsMobileContext() ? <DrawerClose {...props} /> : <DialogClose {...props} />;
}

function ResponsiveDialogPortal(props: React.ComponentProps<typeof DialogPortal>) {
  return useIsMobileContext() ? <DrawerPortal {...props} /> : <DialogPortal {...props} />;
}

function ResponsiveDialogOverlay(props: React.ComponentProps<typeof DialogOverlay>) {
  return useIsMobileContext() ? <DrawerOverlay {...props} /> : <DialogOverlay {...props} />;
}

function ResponsiveDialogContent({
  className,
  ...props
}: React.ComponentProps<typeof DialogContent>) {
  return useIsMobileContext() ? (
    <DrawerContent className={cn("px-4 pb-4", className)} {...props} />
  ) : (
    <DialogContent className={className} {...props} />
  );
}

function ResponsiveDialogHeader(props: React.ComponentProps<typeof DialogHeader>) {
  return useIsMobileContext() ? <DrawerHeader {...props} /> : <DialogHeader {...props} />;
}

function ResponsiveDialogFooter({
  showCloseButton,
  ...props
}: React.ComponentProps<typeof DialogFooter>) {
  return useIsMobileContext() ? (
    <DrawerFooter {...props} />
  ) : (
    <DialogFooter showCloseButton={showCloseButton} {...props} />
  );
}

function ResponsiveDialogTitle(props: React.ComponentProps<typeof DialogTitle>) {
  return useIsMobileContext() ? <DrawerTitle {...props} /> : <DialogTitle {...props} />;
}

function ResponsiveDialogDescription(props: React.ComponentProps<typeof DialogDescription>) {
  return useIsMobileContext() ? <DrawerDescription {...props} /> : <DialogDescription {...props} />;
}

export {
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogOverlay,
  ResponsiveDialogPortal,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
};
