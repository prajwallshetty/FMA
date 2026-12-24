/** The cookie that remembers which portal a payment was started from. */
export const PAY_RETURN_COOKIE = "fma_pay_return";

/** Back to the student's own page when this browser remembers it, otherwise to a plain confirmation. */
export const payReturnPath = (token: string | undefined, cancelled = false) =>
  token && /^[\w-]{20,200}$/.test(token) ? `/student/${token}?tab=rent` : `/pay/done${cancelled ? "?cancelled=1" : ""}`;
