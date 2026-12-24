import { db } from "@/lib/database/client";

/** Keeps what is needed to find an error again, and nothing about who met it: no address, message or input. */
export async function recordError(error: { route: string; method: string; name: string; digest?: string }) {
  await db.errorEvent.create({ data: { route: error.route.slice(0, 200), method: error.method.slice(0, 10), name: error.name.slice(0, 100), digest: error.digest?.slice(0, 100) } });
}
