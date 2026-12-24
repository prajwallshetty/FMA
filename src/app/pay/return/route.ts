import type { NextRequest } from "next/server";
import { redirectTo } from "@/lib/route";

// Where the payment provider sends the browser afterwards. It says nothing about
// whether money arrived: only the provider's signed report does.
export function GET(request: NextRequest) {
  const cancelled = request.nextUrl.searchParams.get("checkout") === "cancelled";
  const token = request.cookies.get("fma_pay_return")?.value;
  return redirectTo(token && /^[\w-]{20,200}$/.test(token) ? `/student/${token}?tab=rent` : `/pay/done${cancelled ? "?cancelled=1" : ""}`);
}
