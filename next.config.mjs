/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Christmas renderer ships its own Chromium binary; keep it out of the bundle.
  serverExternalPackages: ["@sparticuz/chromium"],
  // Chromium's compressed binaries are read from disk at runtime, so make sure
  // the routes that render get them in their serverless bundle on Vercel.
  outputFileTracingIncludes: {
    "/api/render": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/christmas/**": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/simulate": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
}

export default nextConfig
