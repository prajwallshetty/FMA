import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every screen is per-user and the CSP nonce requires dynamic rendering, so
  // prerendered shells have no value here. See docs/ARCHITECTURE.md section 9.
  cacheComponents: false,
  partialPrefetching: false,
  poweredByHeader: false,
  serverExternalPackages: ["@node-rs/argon2", "pg", "embedded-postgres"],
  // Read from disk at run time, so they must ship with the server: fonts for
  // PDFs, and migrations for Settings > System verification.
  outputFileTracingIncludes: { "/*": ["assets/fonts/*.ttf", "prisma/migrations/**/*"] },
  experimental: {
    serverActions: { bodySizeLimit: "5mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // proxy.ts covers pages. API responses hold personal data, so nothing may cache or index them.
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The private link itself is the key, so it must never travel in a Referer header or a search index.
      ...["/student/:path*", "/landlord/:path*"].map((source) => ({
        source,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "private, no-store" }],
      })),
    ];
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "*.amazonaws.com" }],
  },
};

export default nextConfig;
