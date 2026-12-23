import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth/crypto";
import { appUrl, env } from "@/lib/env";
import { applyDeliveryStatus, handleInboundText } from "@/modules/messaging/service";

const STATUS = { sent: "sent", delivered: "delivered", read: "read", failed: "failed", undelivered: "failed" } as const;

// Twilio posts delivery reports and inbound messages here. Its signature is an
// HMAC over the public URL followed by every parameter in alphabetical order.
export async function POST(request: NextRequest) {
  const token = env("TWILIO_AUTH_TOKEN");
  const params = [...new URLSearchParams(await request.text())].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const signed = `${appUrl()}/api/webhooks/whatsapp/twilio${params.map(([k, v]) => k + v).join("")}`;
  const given = request.headers.get("x-twilio-signature") ?? "";
  if (!token || !safeEqual(given, createHmac("sha1", token).update(signed).digest("base64"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  }
  const p = Object.fromEntries(params);
  const status = STATUS[p.MessageStatus as keyof typeof STATUS];
  if (p.MessageSid && status) await applyDeliveryStatus(p.MessageSid, status, new Date(), p.ErrorMessage ?? (p.ErrorCode ? `Twilio error ${p.ErrorCode}` : undefined));
  if (p.From && p.Body && !p.MessageStatus) await handleInboundText(p.From.replace("whatsapp:", ""), p.Body);
  return new NextResponse(null, { status: 200 });
}
