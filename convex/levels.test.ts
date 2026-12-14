import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

// 3. Christmas mode in Convex: secrets never leak, only the render server
// (RENDER_SERVER_KEY) writes scores, the 10 s cooldown, unlocking at 80%.
// Uses fake level code: the real solutions are never in the repo.

const modules = import.meta.glob("./**/*.ts");
const KEY = "test-render-key";
const HIDDEN = ".secret-marker-7f3a { left: -9999px }";
const HIDDEN_HTML = '<div class="secret-marker-html-91c2"></div>';

beforeEach(() => {
  process.env.RENDER_SERVER_KEY = KEY;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T18:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.RENDER_SERVER_KEY;
});

function levelInput(order: number, hiddenCode: string, playerWrites: "html" | "css") {
  return {
    order,
    title: `Level ${order}`,
    playerWrites,
    visibleCode: hiddenCode ? "" : '<div class="visible"></div>',
    hiddenCode,
    starterCode: "",
    hints: ["a", "b"],
    background: "#000000",
    targetImageUrl: `https://example.test/target-${order}.png`,
    weight: [100, 150, 200][order - 1]!,
    timedHints: [
      { afterMinutes: 2, text: `timed-hint-${order}-a` },
      { afterMinutes: 4, text: `timed-hint-${order}-b` },
    ],
  };
}

async function setup(t: ReturnType<typeof convexTest>) {
  const creatorId = await t.run((ctx) =>
    ctx.db.insert("users", { githubId: "host", username: "host" }),
  );
  const gameId = await t.mutation(api.games.createGame, {
    creatorId,
    title: "Santa's Hidden Workshop",
    description: "d",
    referenceImageUrl: "http://x/cover.png",
    hexColors: [],
    durationMinutes: 20,
    gameMode: "christmas",
  });
  await t.mutation(api.levels.seedChristmasLevels, {
    key: KEY,
    gameId,
    creatorId,
    levels: [levelInput(1, "", "css"), levelInput(2, HIDDEN, "html"), levelInput(3, HIDDEN_HTML, "css")],
  });
  await t.mutation(api.games.openLobby, { gameId, creatorId });
  const playerId = await t.mutation(api.players.joinGame, { gameId, handle: "Ada" });
  await t.mutation(api.games.startGame, { gameId, creatorId });
  const entry = await t.query(api.entries.getPlayerEntry, { playerId });
  const levels = await t.query(api.levels.getLevels, { gameId });
  const game = await t.query(api.games.getGame, { gameId });
  return {
    creatorId,
    gameId,
    playerId,
    entryId: entry!._id,
    shortCode: game!.shortCode,
    levelIds: levels.map((l) => l._id) as Id<"levels">[],
  };
}

async function record(
  t: ReturnType<typeof convexTest>,
  entryId: Id<"entries">,
  levelId: Id<"levels">,
  match: number,
) {
  return t.mutation(api.levels.recordCheck, {
    key: KEY,
    entryId,
    levelId,
    code: "x",
    match,
    grid: new Array(48).fill(0),
  });
}

describe("christmas levels", () => {
  test("timed hints unlock per player with server time, never early", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const [l1, l2] = s.levelIds as [Id<"levels">, Id<"levels">];
    const hints = (levelId: Id<"levels">, tick = 0) =>
      t.query(api.levels.getTimedHints, { entryId: s.entryId, levelId, tick });

    const start = Date.now();
    expect(await hints(l1)).toEqual({ hints: [], nextAt: start + 2 * 60_000 });

    vi.advanceTimersByTime(2 * 60_000 + 1_000);
    expect(await hints(l1, 1)).toEqual({ hints: ["timed-hint-1-a"], nextAt: start + 4 * 60_000 });
    // Level 2 is still locked, so its clock hasn't started.
    expect((await hints(l2, 1)).hints).toEqual([]);

    // Clearing Level 1 starts Level 2's clock now, not at game start.
    await record(t, s.entryId, l1, 90);
    vi.advanceTimersByTime(60_000);
    expect((await hints(l2, 2)).hints).toEqual([]);
    vi.advanceTimersByTime(61_000);
    expect((await hints(l2, 3)).hints).toEqual(["timed-hint-2-a"]);
    vi.advanceTimersByTime(4 * 60_000);
    expect(await hints(l1, 4)).toEqual({ hints: ["timed-hint-1-a", "timed-hint-1-b"], nextAt: null });

    // Timed hints never show up in the public level data.
    const levels = JSON.stringify(await t.query(api.levels.getLevels, { gameId: s.gameId }));
    expect(levels).not.toContain("timed-hint");
  });

  test("no public query returns the hidden code during play", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    await t.mutation(api.levels.saveLevelCode, { entryId: s.entryId, levelId: s.levelIds[0]!, code: ".a{}" });
    await record(t, s.entryId, s.levelIds[0]!, 90);

    const results = await Promise.all([
      t.query(api.games.getGameByShortCode, { shortCode: s.shortCode }),
      t.query(api.games.getGame, { gameId: s.gameId }),
      t.query(api.games.getMyGames, { creatorId: s.creatorId }),
      t.query(api.games.getActiveGames, {}),
      t.query(api.levels.getLevels, { gameId: s.gameId }),
      t.query(api.levels.getMyProgress, { entryId: s.entryId }),
      t.query(api.levels.getGameProgress, { gameId: s.gameId }),
      t.query(api.levels.getLevelReveal, { gameId: s.gameId }),
      t.query(api.entries.getGameEntries, { gameId: s.gameId }),
      t.query(api.entries.getPlayerEntry, { playerId: s.playerId }),
      t.query(api.entries.getSubmittedEntries, { gameId: s.gameId }),
      t.query(api.players.getGamePlayers, { gameId: s.gameId }),
      t.query(api.assets.getGameAssets, { gameId: s.gameId }),
    ]);
    const json = JSON.stringify(results);
    expect(json).not.toContain("secret-marker");
    expect(json).not.toContain("hiddenCode");
    // The reveal query is empty until the game is over.
    expect(results[7]).toBeNull();
  });

  test("the hidden code is only served to the render server", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    await expect(
      t.query(api.levels.getSecretForRender, { key: "wrong", levelId: s.levelIds[1]! }),
    ).rejects.toThrow(/Forbidden/);
    const secret = await t.query(api.levels.getSecretForRender, { key: KEY, levelId: s.levelIds[1]! });
    expect(secret?.serverCode).toBe(HIDDEN);
  });

  test("once the game is over the hidden code may be shown on the results page", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    await t.mutation(api.games.endGame, { gameId: s.gameId, creatorId: s.creatorId });
    const reveal = await t.query(api.levels.getLevelReveal, { gameId: s.gameId });
    expect(reveal?.map((l) => l.serverCode)).toEqual(['<div class="visible"></div>', HIDDEN, HIDDEN_HTML]);
  });

  test("recordCheck without the right key is refused", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const args = {
      entryId: s.entryId,
      levelId: s.levelIds[0]!,
      code: "x",
      match: 100,
      grid: [],
    };
    await expect(t.mutation(api.levels.recordCheck, { ...args, key: "nope" })).rejects.toThrow(/Forbidden/);
    await expect(t.mutation(api.levels.recordCheck, { ...args, key: "" })).rejects.toThrow(/Forbidden/);
    delete process.env.RENDER_SERVER_KEY;
    await expect(t.mutation(api.levels.recordCheck, { ...args, key: KEY })).rejects.toThrow(/Forbidden/);
    const progress = await t.query(api.levels.getMyProgress, { entryId: s.entryId });
    expect(progress.every((p) => p.bestMatch === undefined)).toBe(true);
  });

  test("a second check within 10 s is refused", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const reserve = () =>
      t.mutation(api.levels.reserveCheck, { key: KEY, entryId: s.entryId, levelId: s.levelIds[0]! });
    expect((await reserve()).ok).toBe(true);
    vi.advanceTimersByTime(9_000);
    const second = await reserve();
    expect(second).toMatchObject({ ok: false, reason: "cooldown" });
    vi.advanceTimersByTime(1_000);
    expect((await reserve()).ok).toBe(true);
  });

  test("80% sets passedAt and unlocks the next level; below 80% doesn't", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const [l1, l2] = s.levelIds;
    const reserveL2 = () => t.mutation(api.levels.reserveCheck, { key: KEY, entryId: s.entryId, levelId: l2! });

    expect(await record(t, s.entryId, l1!, 79)).toMatchObject({ best: 79, passed: false });
    let mine = await t.query(api.levels.getMyProgress, { entryId: s.entryId });
    expect(mine.find((p) => p.levelId === l1)?.passedAt).toBeUndefined();
    expect(await reserveL2()).toMatchObject({ ok: false, reason: "locked" });
    expect(
      await t.mutation(api.levels.saveLevelCode, { entryId: s.entryId, levelId: l2!, code: "<div>" }),
    ).toMatchObject({ saved: false, reason: "locked" });

    vi.advanceTimersByTime(1_000);
    expect(await record(t, s.entryId, l1!, 80)).toMatchObject({ best: 80, passed: true });
    mine = await t.query(api.levels.getMyProgress, { entryId: s.entryId });
    expect(typeof mine.find((p) => p.levelId === l1)?.passedAt).toBe("number");
    expect((await reserveL2()).ok).toBe(true);
  });

  test("a worse check never lowers the best score", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const l1 = s.levelIds[0]!;
    await record(t, s.entryId, l1, 85);
    expect(await record(t, s.entryId, l1, 40)).toMatchObject({ best: 85, passed: true, improved: false });
    const mine = await t.query(api.levels.getMyProgress, { entryId: s.entryId });
    expect(mine[0]).toMatchObject({ bestMatch: 85, lastMatch: 40, checks: 2 });
  });

  test("no check before the game starts or after time is up", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    vi.advanceTimersByTime(20 * 60_000);
    expect(
      await t.mutation(api.levels.reserveCheck, { key: KEY, entryId: s.entryId, levelId: s.levelIds[0]! }),
    ).toMatchObject({ ok: false, reason: "not-active" });
  });

  test("final checks: one claim, host may end early, then results", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const claim = (creatorId?: Id<"users">) =>
      t.mutation(api.levels.claimFinalization, { key: KEY, gameId: s.gameId, ...(creatorId ? { creatorId } : {}) });

    await t.mutation(api.levels.saveLevelCode, { entryId: s.entryId, levelId: s.levelIds[0]!, code: ".a{}" });
    // A non-host can't end the game while there's time left.
    expect(await claim()).toMatchObject({ ok: false, reason: "time-left" });
    expect(await claim(s.creatorId)).toMatchObject({ ok: true });
    expect(await claim(s.creatorId)).toMatchObject({ ok: false, reason: "in-progress" });
    // Saves stop once final checks start.
    expect(
      await t.mutation(api.levels.saveLevelCode, { entryId: s.entryId, levelId: s.levelIds[0]!, code: ".b{}" }),
    ).toMatchObject({ saved: false });

    const work = await t.query(api.levels.getFinalCheckWork, { key: KEY, gameId: s.gameId });
    expect(work).toEqual([{ entryId: s.entryId, levelId: s.levelIds[0], code: ".a{}" }]);

    await t.mutation(api.levels.completeFinalization, { key: KEY, gameId: s.gameId });
    const game = await t.query(api.games.getGame, { gameId: s.gameId });
    expect(game?.status).toBe("voting");
    expect(typeof game?.finalizedAt).toBe("number");
  });

  test("anyone can trigger the final checks once the clock hits 0", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    vi.advanceTimersByTime(20 * 60_000);
    expect(
      await t.mutation(api.levels.claimFinalization, { key: KEY, gameId: s.gameId }),
    ).toMatchObject({ ok: true });
    // autoEndGameIfTimeUp leaves Christmas games to the final checks.
    expect(await t.mutation(api.games.autoEndGameIfTimeUp, { gameId: s.gameId })).toMatchObject({
      transitioned: false,
    });
  });

  test("only the creator can seed levels, and only with the server key", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const stranger = await t.run((ctx) => ctx.db.insert("users", { githubId: "x", username: "x" }));
    await t.mutation(api.games.resetGame, { gameId: s.gameId, creatorId: s.creatorId });
    const args = { gameId: s.gameId, levels: [levelInput(1, "", "css")] };
    await expect(
      t.mutation(api.levels.seedChristmasLevels, { ...args, key: KEY, creatorId: stranger }),
    ).rejects.toThrow(/Only the creator/);
    await expect(
      t.mutation(api.levels.seedChristmasLevels, { ...args, key: "nope", creatorId: s.creatorId }),
    ).rejects.toThrow(/Forbidden/);
  });

  test("classic games are unchanged: no gameMode on the doc", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => ctx.db.insert("users", { githubId: "h", username: "h" }));
    const gameId = await t.mutation(api.games.createGame, {
      creatorId,
      title: "Classic",
      description: "d",
      referenceImageUrl: "http://x/ref.png",
      hexColors: [],
    });
    const game = await t.run((ctx) => ctx.db.get(gameId));
    expect(game).not.toHaveProperty("gameMode");
    expect(game?.durationMinutes).toBe(15);
  });

  test("deleting a Christmas game removes its levels, secrets and progress", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    await record(t, s.entryId, s.levelIds[0]!, 50);
    const res = await t.mutation(api.games.deleteGame, { gameId: s.gameId, creatorId: s.creatorId });
    // The shared target image is not queued for deletion.
    expect(res.deletedAssetUrls).not.toContain("https://example.test/target-1.png");
    const left = await t.run(async (ctx) => ({
      levels: await ctx.db.query("levels").collect(),
      secrets: await ctx.db.query("levelSecrets").collect(),
      progress: await ctx.db.query("levelProgress").collect(),
    }));
    expect(left).toEqual({ levels: [], secrets: [], progress: [] });
  });
});
