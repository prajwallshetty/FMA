"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const ITEMS: [string, string][] = [
  ["Register student", "students/new"],
  ["Allocate room", "allocations/new"],
  ["New cleaning task", "cleaning/new"],
  ["New maintenance request", "maintenance/new"],
  ["Add property", "properties/new"],
];

export function QuickActions({ area, icon }: { area: string; icon: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="lg" className="h-10 rounded-full px-3 sm:px-4" />}>
        {icon}
        <span className="sr-only sm:not-sr-only">New</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 rounded-2xl">
        {ITEMS.map(([label, path]) => (
          <DropdownMenuItem key={path} render={<Link href={`/${area}/${path}`} />}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
