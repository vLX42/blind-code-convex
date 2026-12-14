import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { GRID_COLS, PASS_THRESHOLD } from "@/lib/christmas";
import { parseLevelConfig, type LevelConfig } from "./levels-config";
import { buildDocument, closeBrowser, findLocalChromium, renderDocument } from "./render";
import { scorePngs, type ScoreResult } from "./score";
import { variantHalves, type Variant } from "./calibration";

// 1. Scorer calibration: proves PASS_THRESHOLD = 80 means "clearly right".
// Renders every version with the real renderer. Needs CHRISTMAS_LEVELS_JSON
// (private, .env.local) and a local Chromium, so it skips in CI.

const raw = process.env.CHRISTMAS_LEVELS_JSON;
const canRun = Boolean(raw) && Boolean(findLocalChromium());
const levels: LevelConfig[] = canRun ? parseLevelConfig(raw) : [];

const results = new Map<string, ScoreResult>();
const targets = new Map<number, Buffer>();

async function render(level: LevelConfig, variant: Variant) {
  const { html, css } = variantHalves(level, variant);
  return renderDocument(buildDocument({ html, css, background: level.background }));
}

describe.skipIf(!canRun)("scorer calibration", () => {
  beforeAll(async () => {
    for (const level of levels) {
      const target = await render(level, "reference");
      targets.set(level.order, target);
      for (const v of ["reference", "empty", "close", "oneWrong"] as Variant[]) {
        const png = await render(level, v);
        results.set(`${level.order}:${v}`, scorePngs(png, target, level.background));
      }
    }
    const table = levels.map((l) => ({
      level: `${l.order}. ${l.title}`,
      reference: results.get(`${l.order}:reference`)!.match,
      empty: results.get(`${l.order}:empty`)!.match,
      close: results.get(`${l.order}:close`)!.match,
      oneWrong: results.get(`${l.order}:oneWrong`)!.match,
    }));
    console.table(table);
  }, 60_000);

  afterAll(async () => {
    await closeBrowser();
  });

  test("the reference solution scores 100%", () => {
    for (const l of levels) expect(results.get(`${l.order}:reference`)!.match, l.title).toBe(100);
  });

  test("an empty submission scores under 5%", () => {
    for (const l of levels) expect(results.get(`${l.order}:empty`)!.match, l.title).toBeLessThan(5);
  });

  test("a close version (shifted 4 px, one colour slightly off) passes", () => {
    for (const l of levels)
      expect(results.get(`${l.order}:close`)!.match, l.title).toBeGreaterThanOrEqual(PASS_THRESHOLD);
  });

  test("a version with one part wrong does not pass", () => {
    for (const l of levels)
      expect(results.get(`${l.order}:oneWrong`)!.match, l.title).toBeLessThan(PASS_THRESHOLD);
  });

  test("the grid marks the wrong area: gift with the bow outside the lid lights up top-centre", () => {
    const grid = results.get("2:oneWrong")!.grid;
    const max = Math.max(...grid);
    const hottest = grid.map((v, i) => ({ v, row: Math.floor(i / GRID_COLS), col: i % GRID_COLS }))
      .filter((c) => c.v === max);
    expect(max).toBeGreaterThan(0);
    for (const c of hottest) {
      expect(c.row, `row of hottest cell`).toBeLessThanOrEqual(1);
      expect(c.col, `col of hottest cell`).toBeGreaterThanOrEqual(2);
      expect(c.col, `col of hottest cell`).toBeLessThanOrEqual(5);
    }
  });
});
