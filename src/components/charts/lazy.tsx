"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";

// The chart library is the largest script in the app. It is only fetched once
// a chart is about to scroll into view, so phones show the page itself first.
const box = "h-56 w-full animate-pulse rounded-2xl bg-muted motion-reduce:animate-none";
const loading = () => <div className={box} aria-hidden />;

function WhenVisible({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setVisible(true), { rootMargin: "200px" });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref}>{visible ? children : loading()}</div>;
}

const Trend = dynamic(() => import("./charts").then((m) => m.TrendChart), { ssr: false, loading });
const Donut = dynamic(() => import("./charts").then((m) => m.DonutChart), { ssr: false, loading });
const Status = dynamic(() => import("./charts").then((m) => m.StatusBars), { ssr: false, loading });
const Bars = dynamic(() => import("./charts").then((m) => m.ReportBars), { ssr: false, loading });

export const TrendChart = (props: React.ComponentProps<typeof Trend>) => <WhenVisible><Trend {...props} /></WhenVisible>;
export const DonutChart = (props: React.ComponentProps<typeof Donut>) => <WhenVisible><Donut {...props} /></WhenVisible>;
export const StatusBars = (props: React.ComponentProps<typeof Status>) => <WhenVisible><Status {...props} /></WhenVisible>;
export const ReportBars = (props: React.ComponentProps<typeof Bars>) => <WhenVisible><Bars {...props} /></WhenVisible>;
