import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/crypto";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { applyDeliveryStatus, handleInboundText } from "@/modules/messaging/service";

// WhatsApp Business Platform (Meta Cloud API) webhook.
// GET answers Meta's one-time verification handshake; POST carries delivery
// reports and inbound messages, signed with the app secret.
export function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const token = env("WHATSAPP_META_VERIFY_TOKEN");
  if (token && q.get("hub.mode") === "subscribe" && safeEqual(q.get("hub.verify_token") ?? "", token)) {
    return new NextResponse(q.get("hub.challenge") ?? "", { status: 200 });
  }
  return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

type Change = { value?: { statuses?: { id: string; status: string; timestamp?: string; errors?: { title?: string; message?: string }[] }[]; messages?: { from: string; type: string; text?: { body: string } }[] } };

export async function POST(request: NextRequest) {
  const secret = env("WHATSAPP_META_APP_SECRET");
  const raw = await request.text();
  const given = request.headers.get("x-hub-signature-256") ?? "";
  if (!secret || !safeEqual(given, `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  try {
    const payload = JSON.parse(raw) as { entry?: { changes?: Change[] }[] };
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const s of change.value?.statuses ?? []) {
          if (s.status !== "sent" && s.status !== "delivered" && s.status !== "read" && s.status !== "failed") continue;
          const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
          await applyDeliveryStatus(s.id, s.status, at, s.errors?.[0]?.message ?? s.errors?.[0]?.title);
        }
        for (const m of change.value?.messages ?? []) {
          if (m.type === "text" && m.text) await handleInboundText(`+${m.from}`, m.text.body);
        }
      }
    }
    return NextResponse.json({ received: true });
  } catch (error) {
    logger.error("WhatsApp webhook failed", { error });
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
