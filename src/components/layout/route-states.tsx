"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function RouteError({ retry }: { retry: () => void }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
      <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-danger-soft text-destructive" aria-hidden>
        <TriangleAlert className="size-6" />
      </span>
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Something went wrong</h1>
      <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">This page could not be loaded. Your data has not been changed.</p>
      <Button className="mt-5" size="lg" onClick={() => retry()}>
        <RotateCcw className="size-4" aria-hidden />
        Try again
      </Button>
    </div>
  );
}

/** Mirrors the real page rhythm — header, tiles, chart row — so the switch to
 *  loaded content does not jump. */
export function RouteLoading() {
  return (
    <div aria-busy="true" aria-label="Loading" role="status" className="space-y-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-40" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-32 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Skeleton className="h-72 rounded-2xl lg:col-span-2" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
      <span className="sr-only">Loading</span>
    </div>
  );
}
