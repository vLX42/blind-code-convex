import { defineConfig } from "vitest/config";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// The Christmas level solutions come from CHRISTMAS_LEVELS_JSON (.env.local,
// never committed). Tests that need them skip when it is missing (e.g. CI).
function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    let value = m[2]!;
    if (/^'.*'$|^".*"$/.test(value)) value = value.slice(1, -1);
    out[m[1]!] = value;
  }
  return out;
}
const env = {
  ...readEnvFile(path.resolve(__dirname, ".env.local")),
  ...process.env,
} as Record<string, string | undefined>;

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // "server-only" throws outside a React Server bundle; tests run the
      // server modules directly.
      "server-only": path.resolve(__dirname, "node_modules/server-only/empty.js"),
    },
  },
  test: {
    // Convex functions run in an edge-like runtime; convex-test needs that env.
    environment: "edge-runtime",
    // The renderer, scorer and ranking are plain Node code.
    environmentMatchGlobs: [["src/**", "node"]],
    server: { deps: { inline: ["convex-test"] } },
    include: ["convex/**/*.test.ts", "src/**/*.test.ts"],
    env: {
      CHRISTMAS_LEVELS_JSON: env.CHRISTMAS_LEVELS_JSON ?? "",
      ...(env.CHROMIUM_PATH ? { CHROMIUM_PATH: env.CHROMIUM_PATH } : {}),
    },
  },
});
