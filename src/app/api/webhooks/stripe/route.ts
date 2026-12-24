import type { NextRequest } from "next/server";
import { webhookRoute } from "@/lib/webhook-route";
import { handlePaymentWebhook } from "@/modules/rent/online";

export const POST = (request: NextRequest) => webhookRoute(request, handlePaymentWebhook);
