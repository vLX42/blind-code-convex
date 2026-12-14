import "server-only";
import type { PlayerWrites } from "@/lib/christmas";

// The Christmas levels, including their solutions, come only from the
// CHRISTMAS_LEVELS_JSON env var. They are never committed (the repo is public)
// and never sent to the browser. Shape:
//
// { "levels": [ { "order": 1, "title": "...", "playerWrites": "css" | "html",
//   "hidden": true | false, "background": "#rrggbb", "weight": 100,
//   "html": "<reference html>", "css": "<reference css>",
//   "pacingMinutes": 5, "hints": ["..."],
//   "timedHints": [{ "afterMinutes": 2, "text": "..." }, ...],
//   "oneWrong": { ...recipe for the calibration test, see OneWrongRecipe } }, ... ] }
//
// "timedHints" unlock per player, counted from when the level opened for them.
//
// "html" + "css" are the full reference solution. The player writes the half
// named by playerWrites. If "hidden" is true the other half stays on the
// server; otherwise it is shown to the player read-only (the warm-up level).

/** How to build the "one part wrong" calibration version of a level. Kept in
 * the private JSON because it hints at the solution. */
export interface OneWrongRecipe {
  /** Drop CSS rules whose selector contains every string of any group. */
  removeRulesWith?: string[][];
  /** Replace radial gradients with their middle colour. */
  flattenRadialGradients?: boolean;
  /** Move the element with class `child` out of `parent`, right after it. */
  moveOut?: { child: string; parent: string };
}

export interface LevelConfig {
  order: number;
  title: string;
  playerWrites: PlayerWrites;
  hidden: boolean;
  background: string;
  weight: number;
  html: string;
  css: string;
  pacingMinutes?: number;
  hints?: string[];
  starterCode?: string;
  timedHints?: { afterMinutes: number; text: string }[];
  oneWrong?: OneWrongRecipe;
}

export function parseLevelConfig(raw: string | undefined | null): LevelConfig[] {
  if (!raw) {
    throw new Error("CHRISTMAS_LEVELS_JSON is not set");
  }
  const parsed = JSON.parse(raw) as { levels?: LevelConfig[] };
  const levels = parsed.levels;
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new Error("CHRISTMAS_LEVELS_JSON has no levels");
  }
  for (const l of levels) {
    if (l.playerWrites !== "html" && l.playerWrites !== "css") {
      throw new Error(`Level ${l.order}: playerWrites must be html or css`);
    }
    if (!/^#[0-9a-f]{6}$/i.test(l.background)) {
      throw new Error(`Level ${l.order}: background must be #rrggbb`);
    }
  }
  return [...levels].sort((a, b) => a.order - b.order);
}

export function loadLevelConfig(): LevelConfig[] {
  return parseLevelConfig(process.env.CHRISTMAS_LEVELS_JSON);
}

/** The half the player writes (the reference answer). */
export function playerHalf(level: LevelConfig): string {
  return level.playerWrites === "css" ? level.css : level.html;
}

/** The half the server supplies (hidden, or shown read-only on the warm-up). */
export function otherHalf(level: LevelConfig): string {
  return level.playerWrites === "css" ? level.html : level.css;
}
