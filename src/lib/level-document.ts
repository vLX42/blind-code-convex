import {
  MAX_CODE_BYTES,
  type PlayerWrites,
} from "./christmas";

// Building the page a level is rendered from: sanitise the player's half and
// join it with the server's half. Pure string code, shared by the server
// renderer and the results page (which shows the final renders after the game).

export class CodeTooLargeError extends Error {
  constructor() {
    super(`Code is larger than ${MAX_CODE_BYTES / 1024} KB`);
  }
}

// ---------------------------------------------------------------------------
// Sanitising
// ---------------------------------------------------------------------------

// Elements a player may use when writing HTML. Anything that can paint pixels
// on its own (img, svg, canvas, video, iframe, object, input, table colours...)
// is dropped, so the hidden stylesheet has to do the drawing.
const ALLOWED_TAGS = new Set([
  "div", "span", "p", "section", "article", "header", "footer", "main",
  "aside", "nav", "ul", "ol", "li", "b", "i", "em", "strong", "small", "br",
]);
// Elements whose content is dropped along with them.
const DROP_WITH_CONTENT = [
  "script", "style", "template", "noscript", "textarea", "title", "svg",
  "math", "iframe", "object", "video", "audio", "canvas", "select", "xmp",
  "noembed", "noframes", "plaintext",
];

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Player HTML: strip <style>, <link>, <script>, every style attribute and any
 * element that could draw by itself. Only class and id attributes survive.
 */
export function sanitizeHtml(input: string): string {
  let html = input.replace(/<!--[\s\S]*?(-->|$)/g, "");
  for (const tag of DROP_WITH_CONTENT) {
    const re = new RegExp(`<${tag}\\b[\\s\\S]*?(<\\/${tag}\\s*>|$)`, "gi");
    html = html.replace(re, "");
  }
  // Rebuild every tag from an allowlist; drop the rest (keep their text).
  html = html.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,
    (_m, slash: string, rawName: string, rawAttrs: string) => {
      const name = rawName.toLowerCase();
      if (!ALLOWED_TAGS.has(name)) return "";
      if (slash) return `</${name}>`;
      const kept: string[] = [];
      const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(rawAttrs))) {
        const attr = (m[1] ?? "").toLowerCase();
        if (attr !== "class" && attr !== "id") continue;
        const value = m[3] ?? m[4] ?? m[5] ?? "";
        kept.push(`${attr}="${escapeAttr(value)}"`);
      }
      return `<${name}${kept.length ? " " + kept.join(" ") : ""}>`;
    },
  );
  // Keep only tags in exactly the shape rebuilt above; every other "<" or ">"
  // (an unterminated tag, a stray quote trick) becomes text.
  html = html.replace(
    /<\/?([a-z]+)(?: (?:class|id)="[^"<>]*")*>|[<>]/g,
    (m: string, name: string | undefined) => {
      if (m === "<") return "&lt;";
      if (m === ">") return "&gt;";
      return name && ALLOWED_TAGS.has(name) ? m : m.replace(/</g, "&lt;").replace(/>/g, "&gt;");
    },
  );
  return html;
}

/**
 * Player CSS: it must stay inside its <style> element and may not load
 * anything (no url(), image-set() or @import, so no data: images either).
 */
export function sanitizeCss(input: string): string {
  return input
    .replace(/</g, "\\3c ")
    .replace(/url\s*\(/gi, "blocked(")
    .replace(/image-set\s*\(/gi, "blocked(")
    .replace(/@import/gi, "@blocked");
}

export function byteLength(code: string): number {
  return new TextEncoder().encode(code).length;
}

export function sanitizeForLevel(playerWrites: PlayerWrites, code: string): string {
  if (byteLength(code) > MAX_CODE_BYTES) throw new CodeTooLargeError();
  return playerWrites === "html" ? sanitizeHtml(code) : sanitizeCss(code);
}

const FREEZE_CSS =
  "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";

/** The page we render: HTML + <style> + CSS on a fixed background. */
export function buildDocument(opts: { html: string; css: string; background: string }): string {
  const bg = /^#[0-9a-f]{3,8}$/i.test(opts.background) ? opts.background : "#ffffff";
  return (
    `<!doctype html><html><head><meta charset="utf-8"></head>` +
    `<body style="margin:0;background:${bg}">` +
    opts.html +
    `<style>${opts.css}</style><style>${FREEZE_CSS}</style></body></html>`
  );
}

/** Join the player's (sanitised) half with the server's half for a level. */
export function buildLevelDocument(opts: {
  playerWrites: PlayerWrites;
  playerCode: string;
  serverCode: string;
  background: string;
}): string {
  const player = sanitizeForLevel(opts.playerWrites, opts.playerCode);
  return opts.playerWrites === "css"
    ? buildDocument({ html: opts.serverCode, css: player, background: opts.background })
    : buildDocument({ html: player, css: opts.serverCode, background: opts.background });
}
