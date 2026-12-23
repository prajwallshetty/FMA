"use client";

import { RouteError } from "@/components/layout/route-states";

export default function Error({ retry }: { retry: () => void }) {
  return <main className="min-h-screen bg-background px-4"><RouteError retry={retry} /></main>;
}
