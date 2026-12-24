import type { NextRequest } from "next/server";
import { webhookRoute } from "@/lib/webhook-route";
import { handleEmailWebhook } from "@/modules/notifications/email-webhook";

export const POST = (request: NextRequest) => webhookRoute(request, handleEmailWebhook);
