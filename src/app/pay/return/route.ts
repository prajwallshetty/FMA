import type { NextRequest } from "next/server";
import { redirectTo } from "@/lib/route";
import { PAY_RETURN_COOKIE, payReturnPath } from "@/modules/rent/pay-return";

// Where the payment provider sends the browser afterwards. It says nothing about
// whether money arrived: only the provider's signed report does.
export function GET(request: NextRequest) {
  const cancelled = request.nextUrl.searchParams.get("checkout") === "cancelled";
  return redirectTo(payReturnPath(request.cookies.get(PAY_RETURN_COOKIE)?.value, cancelled));
}
