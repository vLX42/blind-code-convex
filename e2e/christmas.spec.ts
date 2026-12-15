import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { secretLines } from "./env";

// 4. Full simulated Christmas game, driven through the real /api/render.
// Then: the host leaderboard order matches rankPlayers, the reveal ends on an
// unmistakable winner, and the hidden code never reaches the browser.

const SHOTS = process.env.SCREENSHOT_DIR ?? path.resolve(__dirname, "..", "test-results", "christmas");
mkdirSync(SHOTS, { recursive: true });

interface Sim {
  ok: boolean;
  error?: string;
  game: { id: string; shortCode: string; status: string };
  host: { id: string; githubId: string; username: string };
  players: { handle: string; playerId: string; entryId: string }[];
  standings: { place: number; name: string; total: number; levelsCleared: number; best: (number | null)[] }[];
  expectedWinner: string;
}

const secrets = secretLines();
const hiddenHalves = secretLines({ hiddenOnly: true });

/** Record every websocket frame and response body the page sees. */
function captureTraffic(page: Page) {
  const seen: string[] = [];
  page.on("websocket", (ws) => {
    ws.on("framereceived", (f) => seen.push(typeof f.payload === "string" ? f.payload : f.payload.toString("utf8")));
    ws.on("framesent", (f) => seen.push(typeof f.payload === "string" ? f.payload : f.payload.toString("utf8")));
  });
  page.on("response", async (res) => {
    try {
      const type = res.headers()["content-type"] ?? "";
      if (/javascript|json|html|text|css/.test(type)) seen.push(await res.text());
    } catch {
      /* redirects / aborted */
    }
  });
  return seen;
}

function expectNoSecrets(haystack: string, where: string, lines = secrets) {
  for (const line of lines) {
    // JSON escapes quotes; check both raw and escaped forms.
    const escaped = JSON.stringify(line).slice(1, -1);
    expect(haystack.includes(line) || haystack.includes(escaped), `${where} contains "${line}"`).toBe(false);
  }
}

async function actAsHost(page: Page, sim: Sim) {
  await page.addInitScript((host) => {
    localStorage.setItem("blindcode_user", JSON.stringify(host));
  }, sim.host);
}

test.describe.configure({ mode: "serial" });
test.skip(secrets.length === 0, "CHRISTMAS_LEVELS_JSON is not set");

let sim: Sim;

test("simulate a Christmas game where nobody clears Level 3", async ({ request }) => {
  // In production mode /api/simulate needs ?key=<SIMULATE_SECRET>.
  const key = process.env.SIMULATE_SECRET ? `&key=${encodeURIComponent(process.env.SIMULATE_SECRET)}` : "";
  const res = await request.get(`/api/simulate?mode=christmas&players=8${key}`, { timeout: 120_000 });
  sim = await res.json();
  expect(res.ok(), sim.error).toBe(true);
  expect(sim.game.status).toBe("active");
  expect(sim.standings[0]!.name).toBe(sim.expectedWinner);
  expect(sim.standings.every((s) => s.levelsCleared < 3)).toBe(true);
  const winner = sim.standings[0]!;
  expect(winner.levelsCleared).toBe(2);
  expect(winner.best[2]).toBeGreaterThanOrEqual(50);
  expect(winner.best[2]).toBeLessThan(80);
  // Two players tie on points.
  const totals = sim.standings.map((s) => s.total);
  expect(new Set(totals).size).toBeLessThan(totals.length);
});

test("play screen: blind editor, target, hot spots; no hidden code in the browser", async ({ page }) => {
  const traffic = captureTraffic(page);
  const ada = sim.players.find((p) => p.handle === sim.expectedWinner)!;
  await page.addInitScript(
    ([code, playerId]) => localStorage.setItem(`blindcode_player_${code}`, playerId!),
    [sim.game.shortCode, ada.playerId],
  );
  await page.goto(`/play/${sim.game.shortCode}`);
  await expect(page.getByTestId("christmas-play")).toBeVisible({ timeout: 30_000 });
  // Ada is on Level 3 (Levels 1 and 2 cleared).
  await expect(page.getByTestId("level-step-1")).toContainText("100%");
  const adaL3 = `${sim.standings[0]!.best[2]}%`;
  await expect(page.getByTestId("level-step-3")).toContainText(adaL3);
  await expect(page.getByTestId("best-match")).toHaveText(adaL3);
  await expect(page.getByTestId("hotspots")).toBeVisible();
  await page.waitForTimeout(1500);
  // Ada's code is the reference solution, and the target + hints would let
  // people prepare: blur them so the screenshot can go in a public PR.
  const blur = await page.addStyleTag({
    content: '.ace_text-layer, pre, img[alt^="Target"] { filter: blur(9px); }',
  });
  const hints = page.getByText(">> Hints").locator("..");
  await hints.evaluate((el) => ((el as HTMLElement).style.filter = "blur(9px)"));
  await page.screenshot({ path: path.join(SHOTS, "play-screen.png") });
  await blur.evaluate((el) => (el as HTMLElement).remove());
  await hints.evaluate((el) => ((el as HTMLElement).style.filter = ""));

  // Level 2 shows the class-name hints but never the hidden CSS.
  await page.getByTestId("level-step-2").click();
  await expect(page.getByTestId("best-match")).toHaveText("100%");
  await page.waitForTimeout(500);

  // Check shows your own render over the target (Level 1, a rough bauble).
  await page.getByTestId("level-step-1").click();
  const rough =
    ".string { position: absolute; left: 320px; top: 0; width: 2px; height: 150px; background: #e8c46a; }\n" +
    ".bauble { position: absolute; left: 240px; top: 150px; width: 170px; height: 170px; border-radius: 50%; background: #d01f2f; }";
  await page.evaluate((code) => {
    const el = document.querySelector(".ace_editor") as HTMLElement & { env: { editor: { setValue(v: string, c: number): void } } };
    el.env.editor.setValue(code, 1);
  }, rough);
  await page.waitForTimeout(10_500); // the simulation just used this level's cooldown
  await page.getByTestId("check-button").click();
  const mine = page.getByTestId("my-render");
  await expect(mine).toBeVisible({ timeout: 20_000 });
  expect(await mine.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
  await expect(mine).toHaveCSS("opacity", "0.5");
  await page.getByLabel("Hot spots").uncheck(); // cleaner shots of the overlay itself
  await mine.locator("..").screenshot({ path: path.join(SHOTS, "check-overlay.png") });
  await page.getByTestId("target-view").getByRole("button", { name: "Mine" }).click();
  await expect(mine).toHaveCSS("opacity", "1");
  await mine.locator("..").screenshot({ path: path.join(SHOTS, "check-mine.png") });
  await page.getByTestId("target-view").getByRole("button", { name: "Target" }).click();
  await expect(mine).toHaveCount(0);
  await page.getByLabel("Hot spots").check();

  // Ada's own answers may come back to her; the hidden halves never do.
  expect(hiddenHalves.length).toBeGreaterThan(5);
  expectNoSecrets(await page.content(), "play page DOM", hiddenHalves);
  expectNoSecrets(traffic.join("\n"), "play page network + websocket traffic", hiddenHalves);
});

test("host leaderboard matches rankPlayers, leader in gold", async ({ page }) => {
  const traffic = captureTraffic(page);
  await actAsHost(page, sim);
  await page.goto(`/game/manage/${sim.game.id}`);
  const board = page.getByTestId("live-leaderboard");
  await expect(board).toBeVisible({ timeout: 30_000 });
  const rows = board.getByTestId("leaderboard-row");
  await expect(rows).toHaveCount(sim.standings.length);
  await expect
    .poll(async () => rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-player"))))
    .toEqual(sim.standings.map((s) => s.name));
  const totals = await rows.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-total"))));
  expect(totals).toEqual(sim.standings.map((s) => s.total));
  // Leader's row is gold.
  const leaderBg = await rows.first().evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(leaderBg).toBe("rgb(242, 193, 78)");

  await page.screenshot({ path: path.join(SHOTS, "host-leaderboard-manage.png"), fullPage: true });
  await page.getByRole("button", { name: "TV mode" }).click();
  await page.waitForTimeout(800);
  // TV mode covers the whole screen.
  const box = await board.boundingBox();
  expect(box?.width).toBeGreaterThan(1400);
  await page.screenshot({ path: path.join(SHOTS, "host-leaderboard.png") });
  await page.getByRole("button", { name: "Exit TV" }).click();

  expectNoSecrets(await page.content(), "manage page DOM");
  expectNoSecrets(traffic.join("\n"), "manage page network + websocket traffic");
});

test("results: step through the reveal, the winner is unmistakable", async ({ page, request }) => {
  // Host ends the game: final checks on everyone's code, then results.
  const end = await request.post("/api/christmas/finalize", {
    data: { gameId: sim.game.id, creatorId: sim.host.id },
    timeout: 60_000,
  });
  expect(end.ok()).toBe(true);

  await actAsHost(page, sim);
  await page.goto(`/results/${sim.game.shortCode}`);
  await expect(page.getByTestId("christmas-results")).toBeVisible({ timeout: 30_000 });

  // 3rd, then 2nd, then the winner.
  const next = page.getByTestId("reveal-next");
  for (let i = 0; i < 4 && (await next.isVisible()); i++) {
    await next.click();
    await page.waitForTimeout(400);
  }
  const card = page.getByTestId("winner-card");
  await expect(card).toBeVisible();
  const winner = sim.standings[0]!;
  await expect(page.getByTestId("winner-name")).toHaveText(winner.name);
  await expect(page.getByTestId("winner-label")).toContainText("WINNER");
  await expect(page.getByTestId("winner-total")).toHaveText(`${winner.total} points`);
  await expect(page.getByTestId("winner-levels")).toHaveText("2 of 3 levels");

  // The winner's name is the largest text on the page.
  const sizes = await page.evaluate(() => {
    const name = document.querySelector('[data-testid="winner-name"]')!;
    const nameSize = parseFloat(getComputedStyle(name).fontSize);
    let otherMax = 0;
    let otherText = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      if (!el || !node.textContent?.trim() || name.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size > otherMax) {
        otherMax = size;
        otherText = node.textContent.trim().slice(0, 40);
      }
    }
    return { nameSize, otherMax, otherText };
  });
  expect(sizes.nameSize).toBeGreaterThanOrEqual(64);
  expect(sizes.nameSize, `largest other text: "${sizes.otherText}"`).toBeGreaterThan(sizes.otherMax);

  // Podium and full table, sorted by place.
  await expect(page.getByTestId("podium-card")).toHaveCount(2);
  const tableOrder = await page
    .getByTestId("results-row")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-player")));
  expect(tableOrder).toEqual(sim.standings.map((s) => s.name));

  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(SHOTS, "winner-reveal.png") });
  // The per-level section shows players' renders and the (now public) hidden
  // half; blur code text so the full-page shot doesn't publish solutions.
  await page.addStyleTag({ content: "pre { filter: blur(7px); }" });
  await page.screenshot({ path: path.join(SHOTS, "results-full.png"), fullPage: true });
});
