"use client";

import { RouteError } from "@/components/layout/route-states";

// retry asks the server again. reset would only draw the same failure once more.
export default function Error({ retry }: { retry: () => void }) {
  return <RouteError retry={retry} />;
}
