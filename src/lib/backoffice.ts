import "server-only";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import type { RawParams } from "@/lib/list";

export type AreaProps = { params: Promise<{ area: string }>; searchParams: Promise<RawParams> };
export type RecordProps = { params: Promise<{ area: string; id: string }>; searchParams: Promise<RawParams> };

// Admin and manager share back-office screens. The session must match the URL's area.
export async function backOffice(params: Promise<{ area: string }>) {
  const { area } = await params;
  if (area !== "admin" && area !== "manager") notFound();
  const actor = await requireActor(area === "admin" ? "ADMIN" : "MANAGER");
  return { actor, area, base: `/${area}` };
}

/**
 * For pages only administrators may see. Each such page calls this itself: a
 * check in a layout does not stop the page beneath it from being rendered and
 * sent, because the two are rendered independently.
 */
export async function adminPage(params: Promise<{ area: string }>) {
  const found = await backOffice(params);
  if (found.area !== "admin") notFound();
  return found;
}
