import "server-only";
import type { LevelConfig } from "./levels-config";

// Calibration versions of a level, derived at runtime from the private
// reference solution (CHRISTMAS_LEVELS_JSON). Used by the scorer calibration
// test and by /api/simulate?mode=christmas. Only generic transforms and the
// public class names live here, never solution code.

export interface Halves {
  html: string;
  css: string;
}

const HEX = /#[0-9a-f]{6}\b/gi;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, n));
}

/** Shift a #rrggbb colour by `by` on every channel (wraps down near white). */
export function nudgeHex(hex: string, by = 12): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    clampByte(c + by > 255 ? c - by : c + by),
  );
  return "#" + ch.map((c) => c.toString(16).padStart(2, "0")).join("");
}

/** The colour used most often in the CSS (first one wins a tie). */
export function mostUsedColour(css: string): string | null {
  const counts = new Map<string, number>();
  for (const m of css.match(HEX) ?? []) {
    const k = m.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

/** Everything shifted 4 px right and down, and one colour slightly off. */
export function closeCss(css: string): string {
  const colour = mostUsedColour(css);
  const nudged = colour ? css.replace(new RegExp(colour, "gi"), nudgeHex(colour)) : css;
  return `${nudged}\nbody > * { translate: 4px 4px; }`;
}

interface Rule {
  selector: string;
  body: string;
}

function parseRules(css: string): Rule[] {
  const rules: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) rules.push({ selector: m[1]!.trim(), body: m[2]!.trim() });
  return rules;
}

function printRules(rules: Rule[]): string {
  return rules.map((r) => `${r.selector} { ${r.body} }`).join("\n");
}

/** Drop every rule whose selector matches. */
export function removeRules(css: string, match: (selector: string) => boolean): string {
  return printRules(parseRules(css).filter((r) => !match(r.selector)));
}

/** Replace each radial-gradient(...) with its middle colour stop. */
export function flattenRadialGradients(css: string): string {
  let out = "";
  let i = 0;
  const key = "radial-gradient(";
  while (i < css.length) {
    const at = css.toLowerCase().indexOf(key, i);
    if (at < 0) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    let depth = 0;
    let end = at + key.length - 1;
    for (; end < css.length; end++) {
      if (css[end] === "(") depth++;
      else if (css[end] === ")" && --depth === 0) break;
    }
    const inner = css.slice(at, end + 1);
    const stops = inner.match(HEX) ?? [];
    out += stops[Math.floor(stops.length / 2)] ?? "transparent";
    i = end + 1;
  }
  return out;
}

/** [start, end) of the element that opens at `openAt` (div/span trees only). */
function elementRange(html: string, openAt: number): [number, number] {
  const tagRe = /<(\/?)(div|span)\b[^>]*>/gi;
  tagRe.lastIndex = openAt;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return [openAt, tagRe.lastIndex];
  }
  throw new Error("Unbalanced HTML");
}

function findOpen(html: string, className: string): number {
  const re = new RegExp(`<(div|span)\\b[^>]*class="[^"]*\\b${className}\\b[^"]*"[^>]*>`, "i");
  const m = re.exec(html);
  if (!m) throw new Error(`No .${className} element`);
  return m.index;
}

/** Move the element with `childClass` out of its parent to sit right after it. */
export function moveOutOf(html: string, childClass: string, parentClass: string): string {
  const [cs, ce] = elementRange(html, findOpen(html, childClass));
  const child = html.slice(cs, ce);
  const without = html.slice(0, cs) + html.slice(ce);
  const [, pe] = elementRange(without, findOpen(without, parentClass));
  return without.slice(0, pe) + child + without.slice(pe);
}

/** Remove the element with `className` (and everything inside it). */
export function removeElement(html: string, className: string): string {
  const [s, e] = elementRange(html, findOpen(html, className));
  return html.slice(0, s) + html.slice(e);
}

/**
 * One part wrong, per level:
 *  1. The Bauble: no .shine and a flat colour instead of the gradient.
 *  2. The Gift Box: the bow outside the lid.
 *  3. The Tree: the lights unpositioned.
 */
export function oneWrong(level: LevelConfig): Halves {
  switch (level.order) {
    case 1:
      return {
        html: level.html,
        css: flattenRadialGradients(removeRules(level.css, (s) => s.includes(".shine"))),
      };
    case 2:
      return { html: moveOutOf(level.html, "bow", "lid"), css: level.css };
    case 3:
      return {
        html: level.html,
        css: removeRules(level.css, (s) => s.includes(".layer") && s.includes(".light")),
      };
    default:
      throw new Error(`No one-wrong variant for level ${level.order}`);
  }
}

export type Variant = "reference" | "empty" | "close" | "oneWrong";

/** Both halves of a calibration version. */
export function variantHalves(level: LevelConfig, variant: Variant): Halves {
  switch (variant) {
    case "reference":
      return { html: level.html, css: level.css };
    case "empty":
      return level.playerWrites === "css"
        ? { html: level.html, css: "" }
        : { html: "", css: level.css };
    case "close":
      return { html: level.html, css: closeCss(level.css) };
    case "oneWrong":
      return oneWrong(level);
  }
}

/**
 * The player's half of a calibration version, as a player could send it to
 * Check, or null if a player can't produce it (e.g. a CSS shift on an HTML level).
 */
export function variantPlayerHalf(level: LevelConfig, variant: Variant): string | null {
  const h = variantHalves(level, variant);
  if (level.playerWrites === "css") return h.html === level.html ? h.css : null;
  return h.css === level.css ? h.html : null;
}

/**
 * Named versions a scripted player can send to Check (the player's half only):
 * the calibration versions plus a few with one small part missing. Used by
 * /api/simulate?mode=christmas.
 */
export type ScriptedVersion =
  | Variant
  | "no-shine"
  | "no-cap"
  | "no-string"
  | "no-ribbon-h"
  | "no-bow"
  | "no-pot";

export function scriptedPlayerHalf(level: LevelConfig, version: ScriptedVersion): string {
  const css = (match: (selector: string) => boolean) => removeRules(level.css, match);
  switch (version) {
    case "no-shine":
      return css((s) => s.includes(".shine"));
    case "no-cap":
      return css((s) => s.includes(".cap"));
    case "no-string":
      return css((s) => s.includes(".string"));
    case "no-pot":
      return css((s) => s.includes(".pot"));
    case "no-ribbon-h":
      return removeElement(level.html, "ribbon-h");
    case "no-bow":
      return removeElement(level.html, "bow");
    default: {
      const half = variantPlayerHalf(level, version);
      if (half === null) throw new Error(`Level ${level.order} has no player-made "${version}" version`);
      return half;
    }
  }
}
