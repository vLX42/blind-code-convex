const CHROMIUM_BIN = "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**"

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Christmas renderer ships its own Chromium binary; keep it out of the bundle.
  serverExternalPackages: ["@sparticuz/chromium"],
  // Chromium's compressed binaries are read from disk at runtime, so make sure
  // the routes that render get them in their serverless bundle on Vercel.
  // Use pnpm's real path: going through the node_modules/@sparticuz/chromium
  // symlink puts files inside a symlinked directory, which Vercel rejects on a
  // fresh (uncached) build.
  outputFileTracingIncludes: {
    "/api/render": [CHROMIUM_BIN],
    "/api/christmas/**": [CHROMIUM_BIN],
    "/api/simulate": [CHROMIUM_BIN],
  },
}

export default nextConfig
