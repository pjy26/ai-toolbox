/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
];

const nextConfig = {
  // Paint the static entry pages without waiting for another stylesheet round trip.
  experimental: { inlineCss: true },
  images: {
    domains: [],
  },
  async headers() {
    const assetHeaders = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/brand/:path*", headers: assetHeaders },
      { source: "/stickers/:path*", headers: assetHeaders },
      { source: "/fonts/:path*", headers: assetHeaders },
    ];
  },
  async rewrites() {
    return [
      { source: "/opengraph-image", destination: "/opengraph-image.png" },
      { source: "/twitter-image", destination: "/twitter-image.png" },
    ];
  },
};

module.exports = nextConfig;
