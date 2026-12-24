// Callers can put anything at the start of X-Forwarded-For, and rate limits and
// signature evidence rely on this address. So take the part a trusted proxy
// wrote: Vercel's own header, or the entry added by the last trusted proxy.
export function readClientIp(header: (name: string) => string | null | undefined, onVercel = Boolean(process.env.VERCEL), proxies = Number(process.env.TRUSTED_PROXY_COUNT) || 1) {
  if (onVercel) return header("x-vercel-forwarded-for")?.split(",")[0].trim() || header("x-real-ip") || "unknown";
  const chain = (header("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  return chain.at(-Math.min(proxies, chain.length || 1)) ?? header("x-real-ip") ?? "unknown";
}
