"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";

// Flips a reminder or automation on or off immediately and rolls back if the server refuses.
export function RuleToggle({ id, name, enabled, toggle }: { id: string; name: string; enabled: boolean; toggle: (id: string, enabled: boolean) => Promise<{ ok: boolean; message: string }> }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  return (
    <Switch
      checked={on}
      disabled={pending}
      aria-label={`${name}: ${on ? "on" : "off"}`}
      onCheckedChange={(next) => {
        setOn(next);
        start(async () => {
          const result = await toggle(id, next);
          if (!result.ok) {
            setOn(!next);
            toast.error(result.message);
          } else toast.success(result.message);
        });
      }}
    />
  );
}
