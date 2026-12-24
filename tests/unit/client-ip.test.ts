import { describe, expect, it } from "vitest";
import { readClientIp } from "@/lib/auth/client-ip";

const from = (headers: Record<string, string>) => (name: string) => headers[name];

describe("the caller's address", () => {
  it("cannot be chosen by the caller", () => {
    // The caller sent 1.1.1.1; the proxy added the address it really saw.
    expect(readClientIp(from({ "x-forwarded-for": "1.1.1.1, 9.9.9.9" }), false, 1)).toBe("9.9.9.9");
    expect(readClientIp(from({ "x-forwarded-for": "1.1.1.1, 9.9.9.9, 10.0.0.1" }), false, 2)).toBe("9.9.9.9");
    expect(readClientIp(from({ "x-forwarded-for": "1.1.1.1", "x-vercel-forwarded-for": "9.9.9.9" }), true)).toBe("9.9.9.9");
  });

  it("copes with missing headers", () => {
    expect(readClientIp(from({}), false)).toBe("unknown");
    expect(readClientIp(from({ "x-real-ip": "9.9.9.9" }), true)).toBe("9.9.9.9");
  });
});
