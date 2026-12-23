import "./env-bootstrap";
import type { NextConfig } from "next";

// Where the browser's /api/v1 calls are forwarded. Read at build time.
const apiProxy = (process.env.API_PROXY_URL || "http://localhost:5000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // The app has no next/image. Turning the optimizer off removes the
  // /_next/image endpoint, where most recent Next.js security advisories were.
  images: { unoptimized: true },
  // The dev-only "N" badge sat on top of the Home tab in the bottom bar.
  // Build errors still show as an overlay.
  devIndicators: false,
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${apiProxy}/api/v1/:path*` }];
  },
  async redirects() {
    // Old duplicate route; the strict savings page lives at /savings/strict.
    return [{ source: "/strict-savings", destination: "/savings/strict", permanent: true }];
  },
};

export default nextConfig;
