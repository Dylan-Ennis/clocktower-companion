import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Native/wasm database drivers stay as plain Node requires on the server.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  partialPrefetching: true,
  // Phones on the home network open the dev server by its address (e.g. 192.168.0.102), which the
  // dev server blocks by default; without this the page shows but nothing on it responds.
  allowedDevOrigins: ["192.168.*.*"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
