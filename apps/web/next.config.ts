import "./env-bootstrap";
import type { NextConfig } from "next";

// Where the browser's /api/v1 calls are forwarded. Read at build time.
const apiProxy = (process.env.API_PROXY_URL || "http://localhost:5000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${apiProxy}/api/v1/:path*` }];
  },
  async redirects() {
    // Old duplicate route; the strict savings page lives at /savings/strict.
    return [{ source: "/strict-savings", destination: "/savings/strict", permanent: true }];
  },
};

export default nextConfig;
