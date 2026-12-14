import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** Read a var from the environment or .env.local (Playwright doesn't load it). */
export function envVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const file = path.resolve(__dirname, "..", ".env.local");
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && m[1] === name) return m[2]!.replace(/^'(.*)'$|^"(.*)"$/, "$1$2");
  }
  return undefined;
}

/**
 * Distinctive lines of the private level code (both halves): what must never
 * show up in the browser, the websocket traffic or the repo.
 */
export function secretLines(): string[] {
  const raw = envVar("CHRISTMAS_LEVELS_JSON");
  if (!raw) return [];
  const { levels } = JSON.parse(raw) as {
    levels: { hidden: boolean; playerWrites: "html" | "css"; html: string; css: string }[];
  };
  const lines = new Set<string>();
  for (const l of levels) {
    const hiddenHalf = l.playerWrites === "css" ? l.html : l.css;
    const answer = l.playerWrites === "css" ? l.css : l.html;
    for (const half of [l.hidden ? hiddenHalf : "", answer]) {
      for (const line of half.split("\n")) {
        const t = line.trim();
        if (t.length >= 24) lines.add(t);
      }
    }
  }
  return [...lines];
}
