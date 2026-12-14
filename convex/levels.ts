import { mutation, query, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  CHECK_COOLDOWN_MS,
  CHRISTMAS_DURATION_MINUTES,
  MAX_CODE_BYTES,
  PASS_THRESHOLD,
} from "../src/lib/christmas";
import { nextBest } from "../src/lib/ranking";

// Christmas mode ("Santa's Hidden Workshop") levels and progress.
//
// Anti-cheat:
// - The hidden half lives only in levelSecrets. No public query returns it
//   until the game is in voting or finished.
// - Scores are written only by /api/render, which proves itself with
//   RENDER_SERVER_KEY. No client mutation accepts a match value.

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function assertServerKey(key: string) {
  const expected = process.env.RENDER_SERVER_KEY;
  if (!expected || key.length !== expected.length || key !== expected) {
    throw new Error("Forbidden");
  }
}

function isTimeUp(game: Doc<"games">, now = Date.now()): boolean {
  if (!game.startedAt) return false;
  return now >= game.startedAt + game.durationMinutes * 60_000;
}

function isOver(game: Doc<"games">): boolean {
  return game.status === "voting" || game.status === "finished";
}

async function levelsFor(ctx: QueryCtx, gameId: Id<"games">) {
  const levels = await ctx.db
    .query("levels")
    .withIndex("by_game", (q) => q.eq("gameId", gameId))
    .collect();
  return levels.sort((a, b) => a.order - b.order);
}

async function progressFor(ctx: QueryCtx, entryId: Id<"entries">) {
  return ctx.db
    .query("levelProgress")
    .withIndex("by_entry", (q) => q.eq("entryId", entryId))
    .collect();
}

/** Level 1 is open; each next level opens once the previous one is cleared. */
async function isUnlocked(
  ctx: QueryCtx,
  entryId: Id<"entries">,
  level: Doc<"levels">,
): Promise<boolean> {
  if (level.order <= 1) return true;
  const levels = await levelsFor(ctx, level.gameId);
  const prev = levels.find((l) => l.order === level.order - 1);
  if (!prev) return true;
  const prevProgress = await ctx.db
    .query("levelProgress")
    .withIndex("by_entry_level", (q) => q.eq("entryId", entryId).eq("levelId", prev._id))
    .first();
  return prevProgress?.passedAt !== undefined;
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

// ---------------------------------------------------------------------------
// Public queries (never return hiddenCode during play)
// ---------------------------------------------------------------------------

/** The levels of a game, as players see them. */
export const getLevels = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, args) => {
    const levels = await levelsFor(ctx, args.gameId);
    return levels.map((l) => ({
      _id: l._id,
      order: l.order,
      title: l.title,
      playerWrites: l.playerWrites,
      visibleCode: l.visibleCode,
      starterCode: l.starterCode,
      hints: l.hints,
      background: l.background,
      targetImageUrl: l.targetImageUrl,
      weight: l.weight,
      pacingMinutes: l.pacingMinutes,
    }));
  },
});

/** One player's own progress, including their saved code and last hot spots. */
export const getMyProgress = query({
  args: { entryId: v.id("entries") },
  handler: async (ctx, args) => {
    const rows = await progressFor(ctx, args.entryId);
    return rows.map((p) => ({
      levelId: p.levelId,
      code: p.code,
      bestMatch: p.bestMatch,
      lastMatch: p.lastMatch,
      lastGrid: p.lastGrid,
      passedAt: p.passedAt,
      lastCheckAt: p.lastCheckAt,
      checks: p.checks,
    }));
  },
});

/**
 * The timed hints a player has earned on a level. The clock starts when the
 * level opened for them (game start for Level 1, clearing the previous level
 * otherwise) and the server's time decides, so hints that aren't due never
 * leave the server. `tick` does nothing except make the client ask again.
 */
export const getTimedHints = query({
  args: { entryId: v.id("entries"), levelId: v.id("levels"), tick: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const none = { hints: [] as string[], nextAt: null as number | null };
    const level = await ctx.db.get(args.levelId);
    const entry = await ctx.db.get(args.entryId);
    if (!level || !entry || entry.gameId !== level.gameId) return none;
    const game = await ctx.db.get(level.gameId);
    if (!game?.startedAt) return none;
    const secret = await ctx.db
      .query("levelSecrets")
      .withIndex("by_level", (q) => q.eq("levelId", level._id))
      .first();
    const timed = [...(secret?.timedHints ?? [])].sort((a, b) => a.afterMinutes - b.afterMinutes);
    if (timed.length === 0) return none;

    let openedAt = game.startedAt;
    if (level.order > 1) {
      const prev = (await levelsFor(ctx, level.gameId)).find((l) => l.order === level.order - 1);
      if (prev) {
        const prevProgress = await ctx.db
          .query("levelProgress")
          .withIndex("by_entry_level", (q) => q.eq("entryId", args.entryId).eq("levelId", prev._id))
          .first();
        if (prevProgress?.passedAt === undefined) return none;
        openedAt = prevProgress.passedAt;
      }
    }
    const now = Date.now();
    const dueAt = (h: { afterMinutes: number }) => openedAt + h.afterMinutes * 60_000;
    const next = timed.find((h) => dueAt(h) > now);
    return {
      hints: timed.filter((h) => dueAt(h) <= now).map((h) => h.text),
      nextAt: next ? dueAt(next) : null,
    };
  },
});

/** Everyone's best scores, for the live leaderboard and results (no code). */
export const getGameProgress = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, args) => {
    const levels = await levelsFor(ctx, args.gameId);
    const entries = await ctx.db
      .query("entries")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    const progress = await ctx.db
      .query("levelProgress")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    const players = await Promise.all(
      entries.map(async (e) => {
        const player = await ctx.db.get(e.playerId);
        const mine = progress.filter((p) => p.entryId === e._id);
        const lastImprovedAt = mine.reduce<number | null>(
          (acc, p) =>
            p.lastImprovedAt !== undefined ? Math.max(acc ?? 0, p.lastImprovedAt) : acc,
          null,
        );
        return {
          entryId: e._id,
          playerId: e.playerId,
          name: player?.handle ?? "Unknown",
          lastImprovedAt,
          levels: levels.map((l) => {
            const p = mine.find((m) => m.levelId === l._id);
            return {
              levelId: l._id,
              order: l.order,
              weight: l.weight,
              bestMatch: p?.bestMatch ?? null,
              checks: p?.checks ?? 0,
            };
          }),
        };
      }),
    );
    return {
      levels: levels.map((l) => ({ _id: l._id, order: l.order, title: l.title, weight: l.weight })),
      players,
    };
  },
});

/**
 * After the game: each level with its hidden half and every player's final
 * code, so the results page can render the top three. Null during play.
 */
export const getLevelReveal = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, args) => {
    const game = await ctx.db.get(args.gameId);
    if (!game || !isOver(game)) return null;
    const levels = await levelsFor(ctx, args.gameId);
    const progress = await ctx.db
      .query("levelProgress")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    return Promise.all(
      levels.map(async (l) => {
        const secret = await ctx.db
          .query("levelSecrets")
          .withIndex("by_level", (q) => q.eq("levelId", l._id))
          .first();
        return {
          levelId: l._id,
          order: l.order,
          title: l.title,
          playerWrites: l.playerWrites,
          background: l.background,
          targetImageUrl: l.targetImageUrl,
          serverCode: secret?.hiddenCode || l.visibleCode,
          entries: progress
            .filter((p) => p.levelId === l._id)
            .map((p) => ({ entryId: p.entryId, code: p.code, bestMatch: p.bestMatch ?? 0 })),
        };
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Player mutations (no scores)
// ---------------------------------------------------------------------------

/** Autosave the player's code for a level. Refused after time is up. */
export const saveLevelCode = mutation({
  args: { entryId: v.id("entries"), levelId: v.id("levels"), code: v.string() },
  handler: async (ctx, args) => {
    const entry = await ctx.db.get(args.entryId);
    const level = await ctx.db.get(args.levelId);
    if (!entry || !level || entry.gameId !== level.gameId) throw new Error("Not found");
    const game = await ctx.db.get(level.gameId);
    if (!game || game.status !== "active" || game.finalizingAt !== undefined) {
      return { saved: false, reason: "not-active" as const };
    }
    if (byteLength(args.code) > MAX_CODE_BYTES) return { saved: false, reason: "too-large" as const };
    if (!(await isUnlocked(ctx, args.entryId, level))) return { saved: false, reason: "locked" as const };

    const existing = await ctx.db
      .query("levelProgress")
      .withIndex("by_entry_level", (q) => q.eq("entryId", args.entryId).eq("levelId", args.levelId))
      .first();
    if (existing) {
      if (existing.code !== args.code) await ctx.db.patch(existing._id, { code: args.code });
    } else {
      await ctx.db.insert("levelProgress", {
        gameId: level.gameId,
        entryId: args.entryId,
        levelId: args.levelId,
        code: args.code,
        checks: 0,
      });
    }
    return { saved: true as const };
  },
});

// ---------------------------------------------------------------------------
// Render-server functions (RENDER_SERVER_KEY)
// ---------------------------------------------------------------------------

/**
 * Reserve a check: refused if the game isn't running, the level is locked or
 * the last check for this entry + level was under 10 s ago.
 */
export const reserveCheck = mutation({
  args: { key: v.string(), entryId: v.id("entries"), levelId: v.id("levels") },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const now = Date.now();
    const entry = await ctx.db.get(args.entryId);
    const level = await ctx.db.get(args.levelId);
    if (!entry || !level || entry.gameId !== level.gameId) {
      return { ok: false as const, reason: "not-found" as const };
    }
    const game = await ctx.db.get(level.gameId);
    if (!game || game.status !== "active" || game.finalizingAt !== undefined || isTimeUp(game, now)) {
      return { ok: false as const, reason: "not-active" as const };
    }
    if (!(await isUnlocked(ctx, args.entryId, level))) {
      return { ok: false as const, reason: "locked" as const };
    }
    const existing = await ctx.db
      .query("levelProgress")
      .withIndex("by_entry_level", (q) => q.eq("entryId", args.entryId).eq("levelId", args.levelId))
      .first();
    if (existing?.lastCheckAt !== undefined && now - existing.lastCheckAt < CHECK_COOLDOWN_MS) {
      return {
        ok: false as const,
        reason: "cooldown" as const,
        retryInMs: CHECK_COOLDOWN_MS - (now - existing.lastCheckAt),
      };
    }
    if (existing) {
      await ctx.db.patch(existing._id, { lastCheckAt: now });
    } else {
      await ctx.db.insert("levelProgress", {
        gameId: level.gameId,
        entryId: args.entryId,
        levelId: args.levelId,
        code: "",
        checks: 0,
        lastCheckAt: now,
      });
    }
    return {
      ok: true as const,
      playerWrites: level.playerWrites,
      background: level.background,
      targetImageUrl: level.targetImageUrl,
    };
  },
});

/** The server half of a level, for rendering. */
export const getSecretForRender = query({
  args: { key: v.string(), levelId: v.id("levels") },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const level = await ctx.db.get(args.levelId);
    if (!level) return null;
    const secret = await ctx.db
      .query("levelSecrets")
      .withIndex("by_level", (q) => q.eq("levelId", args.levelId))
      .first();
    return {
      serverCode: secret?.hiddenCode || level.visibleCode,
      playerWrites: level.playerWrites,
      background: level.background,
      targetImageUrl: level.targetImageUrl,
    };
  },
});

/** Store a check result. Only the best score per level counts. */
export const recordCheck = mutation({
  args: {
    key: v.string(),
    entryId: v.id("entries"),
    levelId: v.id("levels"),
    code: v.string(),
    match: v.number(),
    grid: v.array(v.number()),
  },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const now = Date.now();
    const level = await ctx.db.get(args.levelId);
    const entry = await ctx.db.get(args.entryId);
    if (!level || !entry || entry.gameId !== level.gameId) throw new Error("Not found");
    const match = Math.max(0, Math.min(100, Math.floor(args.match)));

    let row = await ctx.db
      .query("levelProgress")
      .withIndex("by_entry_level", (q) => q.eq("entryId", args.entryId).eq("levelId", args.levelId))
      .first();
    if (!row) {
      const id = await ctx.db.insert("levelProgress", {
        gameId: level.gameId,
        entryId: args.entryId,
        levelId: args.levelId,
        code: args.code,
        checks: 0,
      });
      row = (await ctx.db.get(id))!;
    }
    const best = nextBest(row.bestMatch, match);
    const improved = row.bestMatch === undefined || best > row.bestMatch;
    const passedNow = row.passedAt === undefined && best >= PASS_THRESHOLD;
    await ctx.db.patch(row._id, {
      code: args.code,
      lastMatch: match,
      lastGrid: args.grid,
      checks: row.checks + 1,
      ...(improved ? { bestMatch: match, lastImprovedAt: now } : {}),
      ...(passedNow ? { passedAt: now } : {}),
    });
    return { best, passed: best >= PASS_THRESHOLD, improved };
  },
});

/** Replace a game's levels (host only, called by /api/christmas/seed). */
export const seedChristmasLevels = mutation({
  args: {
    key: v.string(),
    gameId: v.id("games"),
    creatorId: v.id("users"),
    levels: v.array(
      v.object({
        order: v.number(),
        title: v.string(),
        playerWrites: v.union(v.literal("html"), v.literal("css")),
        visibleCode: v.string(),
        hiddenCode: v.string(),
        starterCode: v.string(),
        hints: v.array(v.string()),
        background: v.string(),
        targetImageUrl: v.string(),
        weight: v.number(),
        pacingMinutes: v.optional(v.number()),
        timedHints: v.optional(v.array(v.object({ afterMinutes: v.number(), text: v.string() }))),
      }),
    ),
  },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const game = await ctx.db.get(args.gameId);
    if (!game) throw new Error("Game not found");
    if (game.creatorId !== args.creatorId) throw new Error("Only the creator can set up levels");
    if (game.status !== "draft" && game.status !== "lobby") {
      throw new Error("Levels can only change before the game starts");
    }

    for (const old of await levelsFor(ctx, args.gameId)) await ctx.db.delete(old._id);
    const secrets = await ctx.db
      .query("levelSecrets")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    for (const s of secrets) await ctx.db.delete(s._id);
    const progress = await ctx.db
      .query("levelProgress")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    for (const p of progress) await ctx.db.delete(p._id);

    for (const l of args.levels) {
      const { hiddenCode, timedHints, ...pub } = l;
      const levelId = await ctx.db.insert("levels", { gameId: args.gameId, ...pub });
      await ctx.db.insert("levelSecrets", { levelId, gameId: args.gameId, hiddenCode, timedHints });
    }
    const first = [...args.levels].sort((a, b) => a.order - b.order)[0];
    await ctx.db.patch(args.gameId, {
      gameMode: "christmas",
      durationMinutes: game.durationMinutes || CHRISTMAS_DURATION_MINUTES,
      ...(first ? { referenceImageUrl: first.targetImageUrl } : {}),
    });
    return { levels: args.levels.length };
  },
});

/**
 * Start the end-of-game final checks (only once). Allowed when the clock has
 * run out, or any time for the host. Saves are refused from here on.
 */
export const claimFinalization = mutation({
  args: { key: v.string(), gameId: v.id("games"), creatorId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const now = Date.now();
    const game = await ctx.db.get(args.gameId);
    if (!game || game.gameMode !== "christmas") return { ok: false as const, reason: "not-christmas" };
    if (game.status !== "active") return { ok: false as const, reason: "not-active" };
    const isHost = args.creatorId !== undefined && args.creatorId === game.creatorId;
    if (!isHost && !isTimeUp(game, now)) return { ok: false as const, reason: "time-left" };
    // A claim older than 2 minutes is treated as crashed and can be retaken.
    if (game.finalizingAt !== undefined && now - game.finalizingAt < 120_000) {
      return { ok: false as const, reason: "in-progress" };
    }
    await ctx.db.patch(args.gameId, { finalizingAt: now });
    return { ok: true as const };
  },
});

/** The final-check work list: every player's saved code on every unlocked level. */
export const getFinalCheckWork = query({
  args: { key: v.string(), gameId: v.id("games") },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const levels = await levelsFor(ctx, args.gameId);
    const progress = await ctx.db
      .query("levelProgress")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    const work: { entryId: Id<"entries">; levelId: Id<"levels">; code: string }[] = [];
    for (const p of progress) {
      if (!p.code.trim()) continue;
      const level = levels.find((l) => l._id === p.levelId);
      if (!level) continue;
      if (await isUnlocked(ctx, p.entryId, level)) {
        work.push({ entryId: p.entryId, levelId: p.levelId, code: p.code });
      }
    }
    return work;
  },
});

/** After the final checks: submit every entry and move to results. */
export const completeFinalization = mutation({
  args: { key: v.string(), gameId: v.id("games") },
  handler: async (ctx, args) => {
    assertServerKey(args.key);
    const now = Date.now();
    const game = await ctx.db.get(args.gameId);
    if (!game) throw new Error("Game not found");
    if (game.status !== "active") return { ok: true };
    const entries = await ctx.db
      .query("entries")
      .withIndex("by_game", (q) => q.eq("gameId", args.gameId))
      .collect();
    for (const e of entries) {
      if (!e.isSubmitted) await ctx.db.patch(e._id, { isSubmitted: true, submittedAt: now });
    }
    await ctx.db.patch(args.gameId, {
      status: "voting",
      endedAt: now,
      finalizedAt: now,
      revealStep: 0,
    });
    return { ok: true };
  },
});
