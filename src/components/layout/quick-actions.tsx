"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { Permission } from "@/lib/permissions/matrix";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const ITEMS: [string, string, Permission][] = [
  ["Register student", "students/new", "students.write"],
  ["Allocate room", "allocations/new", "allocations.write"],
  ["New cleaning task", "cleaning/new", "cleaning.manage"],
  ["New maintenance request", "maintenance/new", "maintenance.create"],
  ["Plan an inspection", "inspections/new", "checkin.write"],
  ["Check-in / Check-out", "check-in-out", "checkin.write"],
  ["Add property", "properties/new", "properties.write"],
];

export function QuickActions({ area, icon, permissions }: { area: string; icon: ReactNode; permissions: string[] }) {
  const items = ITEMS.filter(([, , permission]) => permissions.includes(permission));
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="lg" className="h-10 rounded-full px-3 sm:px-4" />}>
        {icon}
        <span className="sr-only sm:not-sr-only">New</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 rounded-2xl">
        {items.map(([label, path]) => (
          <DropdownMenuItem key={path} render={<Link href={`/${area}/${path}`} />}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
