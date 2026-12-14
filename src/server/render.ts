import "server-only";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Browser } from "puppeteer-core";
import { RENDER_HEIGHT, RENDER_WIDTH } from "@/lib/christmas";

export {
  buildDocument,
  buildLevelDocument,
  CodeTooLargeError,
  sanitizeCss,
  sanitizeForLevel,
  sanitizeHtml,
} from "@/lib/level-document";

// Render a level document in headless Chromium: JavaScript off, network
// blocked (only the data: URL of the document itself loads), animations off.
// Sanitising and joining the halves lives in @/lib/level-document.

const RENDER_TIMEOUT_MS = 3000;

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

function isServerless(): boolean {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

/** A locally installed Chromium for dev and tests. */
export function findLocalChromium(): string | null {
  const fromEnv = process.env.CHROMIUM_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const candidates: string[] = [];
  const pwCache =
    process.platform === "darwin"
      ? join(homedir(), "Library/Caches/ms-playwright")
      : join(homedir(), ".cache/ms-playwright");
  if (existsSync(pwCache)) {
    const shells = readdirSync(pwCache)
      .filter((d) => d.startsWith("chromium_headless_shell-"))
      .sort()
      .reverse();
    for (const dir of shells) {
      for (const sub of [
        "chrome-headless-shell-mac-arm64/chrome-headless-shell",
        "chrome-headless-shell-mac-x64/chrome-headless-shell",
        "chrome-headless-shell-linux64/chrome-headless-shell",
        "chrome-linux/headless_shell",
      ]) {
        candidates.push(join(pwCache, dir, sub));
      }
    }
  }
  candidates.push(
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  );
  return candidates.find((p) => existsSync(p)) ?? null;
}

let browserPromise: Promise<Browser> | null = null;

async function launchBrowser(): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;
  if (isServerless()) {
    const chromium = (await import("@sparticuz/chromium")).default;
    return puppeteer.launch({
      args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
      executablePath: await chromium.executablePath(),
      headless: "shell",
    });
  }
  const executablePath = findLocalChromium();
  if (!executablePath) {
    throw new Error(
      "No local Chromium found. Install one (pnpm exec playwright install chromium-headless-shell) or set CHROMIUM_PATH.",
    );
  }
  return puppeteer.launch({
    executablePath,
    headless: "shell",
    args: ["--no-sandbox", "--font-render-hinting=none", "--disable-gpu"],
  });
}

async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b && b.connected) return b;
  }
  browserPromise = launchBrowser();
  return browserPromise;
}

export async function closeBrowser(): Promise<void> {
  if (!browserPromise) return;
  const b = await browserPromise.catch(() => null);
  browserPromise = null;
  await b?.close().catch(() => undefined);
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Render a full document to a 600 x 400 PNG. */
export async function renderDocument(doc: string): Promise<Buffer> {
  const browser = await getBrowser();
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setViewport({ width: RENDER_WIDTH, height: RENDER_HEIGHT, deviceScaleFactor: 1 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      if (req.url().startsWith("data:")) void req.continue();
      else void req.abort();
    });
    const url = `data:text/html;charset=utf-8;base64,${Buffer.from(doc, "utf8").toString("base64")}`;
    const png = await withTimeout(
      (async () => {
        await page.goto(url, { waitUntil: "load", timeout: RENDER_TIMEOUT_MS });
        return page.screenshot({
          type: "png",
          clip: { x: 0, y: 0, width: RENDER_WIDTH, height: RENDER_HEIGHT },
        });
      })(),
      RENDER_TIMEOUT_MS,
      "Render",
    );
    return Buffer.from(png);
  } finally {
    await context.close().catch(() => undefined);
  }
}
