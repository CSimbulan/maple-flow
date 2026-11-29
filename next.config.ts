import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Mongoose must run as a normal Node module, not bundled.
  serverExternalPackages: ["mongoose"],
  // Workspace pages moved from /o/... (for "organization") to /w/...; keep old links working.
  async redirects() {
    return [{ source: "/o/:path*", destination: "/w/:path*", permanent: true }];
  },
  // Safety headers on every response. A full Content-Security-Policy would need nonces for
  // Next's and MUI's inline scripts and styles; for now it only stops other sites framing us.
  async headers() {
    const security = [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ];
    if (process.env.NODE_ENV === "production") {
      // Browsers then use HTTPS only for two years (they ignore this over plain HTTP).
      security.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains",
      });
    }
    return [{ source: "/:path*", headers: security }];
  },
};

export default nextConfig;
