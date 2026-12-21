/**
 * API_URL (in .env.local) = address of the NestJS backend in backend/ (PostgreSQL on Neon + Socket.IO).
 * When set, every /api/* call from the browser is forwarded to it, so pages, file links and the CSV export
 * keep working unchanged, and the session cookie stays on this site.
 * When not set, the web app falls back to its built-in demo server (app/api, JSON file).
 */
const API_URL = (process.env.API_URL ?? "").replace(/\/$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // hide the "N" dev badge — it sat on top of the user's avatar at the bottom of the side menu
  devIndicators: false,
  // Allow four 5 MiB review files plus multipart headers on the NestJS proxy.
  ...((API_URL || process.env.NODE_ENV === "development") && { experimental: { proxyClientMaxBodySize: "21mb" } }),
  env: {
    // where the browser opens the Socket.IO connection for live updates
    NEXT_PUBLIC_REALTIME_URL: API_URL,
  },
  async rewrites() {
    if (!API_URL) return [];
    return {
      // beforeFiles: the backend wins over the built-in app/api routes
      beforeFiles: [
        // Keep the local session cookie same-origin. The dev server already trusts the API certificate.
        ...(process.env.NODE_ENV === "development" && API_URL === "https://127.0.0.1:4443"
          ? [{ source: "/dev-socket", destination: API_URL + "/socket.io/" }] : []),
        { source: "/api/:path*", destination: `${API_URL}/api/:path*` },
        // the Office editor pages (spreadsheet), served by the backend
        { source: "/office-editor/:path*", destination: `${API_URL}/office-editor/:path*` },
      ],
    };
  },
};

export default nextConfig;
