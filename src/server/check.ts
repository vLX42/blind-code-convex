import "server-only";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { PASS_THRESHOLD } from "@/lib/christmas";
import { convexClient, renderServerKey } from "./convex";
import { buildLevelDocument, CodeTooLargeError, renderDocument } from "./render";
import { scorePngs } from "./score";
import { getTargetPng } from "./targets";

// One Check: reserve (10 s cooldown), fetch the hidden half, render, score,
// store. Returns the score, the hot spot grid and, for a player's own check,
// their render (so the play screen can overlay it on the target).

export interface CheckResult {
  match: number;
  best: number;
  passed: boolean;
  grid: number[];
  /** The player's render as a PNG data URL. Left out of the end-of-game checks. */
  image?: string;
}

export type CheckOutcome =
  | { ok: true; result: CheckResult }
  | { ok: false; status: number; error: string; retryInMs?: number };

export async function runCheck(opts: {
  entryId: Id<"entries">;
  levelId: Id<"levels">;
  code: string;
  /** The end-of-game check: no cooldown, runs after the clock stops. */
  final?: boolean;
}): Promise<CheckOutcome> {
  const convex = convexClient();
  const key = renderServerKey();

  if (!opts.final) {
    const reserved = await convex.mutation(api.levels.reserveCheck, {
      key,
      entryId: opts.entryId,
      levelId: opts.levelId,
    });
    if (!reserved.ok) {
      switch (reserved.reason) {
        case "cooldown":
          return { ok: false, status: 429, error: "Wait a moment between checks", retryInMs: reserved.retryInMs };
        case "locked":
          return { ok: false, status: 403, error: "This level is locked" };
        case "not-active":
          return { ok: false, status: 409, error: "The game is not running" };
        default:
          return { ok: false, status: 404, error: "Not found" };
      }
    }
  }

  const secret = await convex.query(api.levels.getSecretForRender, { key, levelId: opts.levelId });
  if (!secret) return { ok: false, status: 404, error: "Level not found" };

  let doc: string;
  try {
    doc = buildLevelDocument({
      playerWrites: secret.playerWrites,
      playerCode: opts.code,
      serverCode: secret.serverCode,
      background: secret.background,
    });
  } catch (e) {
    if (e instanceof CodeTooLargeError) return { ok: false, status: 413, error: e.message };
    throw e;
  }

  const [png, target] = await Promise.all([
    renderDocument(doc),
    getTargetPng(secret.targetImageUrl),
  ]);
  const score = scorePngs(png, target, secret.background);

  const stored = await convex.mutation(api.levels.recordCheck, {
    key,
    entryId: opts.entryId,
    levelId: opts.levelId,
    code: opts.code,
    match: score.match,
    grid: score.grid,
  });

  return {
    ok: true,
    result: {
      match: score.match,
      best: stored.best,
      passed: stored.best >= PASS_THRESHOLD,
      grid: score.grid,
      ...(opts.final ? {} : { image: `data:image/png;base64,${Buffer.from(png).toString("base64")}` }),
    },
  };
}
