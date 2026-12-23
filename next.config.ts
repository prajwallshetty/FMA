import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every screen is per-user and the CSP nonce requires dynamic rendering, so
  // prerendered shells have no value here. See docs/ARCHITECTURE.md section 9.
  cacheComponents: false,
  partialPrefetching: false,
  poweredByHeader: false,
  serverExternalPackages: ["@node-rs/argon2", "pg", "embedded-postgres"],
  // Read from disk when a PDF is made, so they must ship with the server.
  outputFileTracingIncludes: { "/*": ["assets/fonts/*.ttf"] },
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
  images: {
    remotePatterns: [{ protocol: "https", hostname: "*.amazonaws.com" }],
  },
};

export default nextConfig;
