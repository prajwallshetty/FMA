"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { toggleRule } from "@/modules/messaging/actions";

// Flips a reminder on or off immediately and rolls back if the server refuses.
export function RuleToggle({ id, name, enabled, disabled }: { id: string; name: string; enabled: boolean; disabled?: boolean }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  // The toggle sits inside a <summary>; clicking it must not expand the rule.
  return (
    <span onClick={(e) => e.stopPropagation()}>
    <Switch
      checked={on}
      disabled={disabled || pending}
      aria-label={`${name}: ${on ? "on" : "off"}`}
      onCheckedChange={(next) => {
        setOn(next);
        start(async () => {
          const result = await toggleRule(id, next);
          if (!result.ok) {
            setOn(!next);
            toast.error(result.message);
          } else toast.success(result.message);
        });
      }}
    />
    </span>
  );
}
