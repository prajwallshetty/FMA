"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Tabs } from "@/components/ui/tabs";

/** Tabs that follow the address, so links to a tab, reloading and the back button all work. */
export function PortalTabs({ tabs, children }: { tabs: string[]; children: ReactNode }) {
  const params = useSearchParams();
  const wanted = params.get("tab");
  return (
    <Tabs
      value={wanted && tabs.includes(wanted) ? wanted : tabs[0]}
      onValueChange={(value) => {
        const next = new URLSearchParams(window.location.search);
        next.set("tab", String(value));
        window.history.replaceState(null, "", `?${next}`);
      }}
      className="gap-4"
    >
      {children}
    </Tabs>
  );
}
