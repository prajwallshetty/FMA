import type { Instrumentation } from "next";
import { logger } from "@/lib/logger";

// Unhandled server errors reach the platform log as structured JSON. Forward
// that log to an alerting service; see docs/DEPLOYMENT.md. The route is logged,
// not the address: /student/<token> would write a working private link into it.
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const digest = error && typeof error === "object" && "digest" in error ? String(error.digest) : undefined;
  logger.error("Unhandled request error", { error, digest, route: context.routePath, kind: context.routeType, method: request.method });
};
