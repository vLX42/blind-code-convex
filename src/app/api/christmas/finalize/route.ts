import { NextRequest, NextResponse } from "next/server";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { runCheck } from "@/server/check";
import { convexClient, renderServerKey } from "@/server/convex";

// End a Christmas game. When the clock hits 0 (anyone may call) or when the
// host ends early (creatorId), every player's current code on every unlocked
// level gets one final check, then the game moves to results. Runs once:
// Convex hands out a single claim.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CONCURRENCY = 3;

export async function POST(req: NextRequest) {
  let body: { gameId?: unknown; creatorId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { gameId, creatorId } = body;
  if (typeof gameId !== "string") {
    return NextResponse.json({ error: "gameId is required" }, { status: 400 });
  }

  try {
    const convex = convexClient();
    const key = renderServerKey();
    const claim = await convex.mutation(api.levels.claimFinalization, {
      key,
      gameId: gameId as Id<"games">,
      ...(typeof creatorId === "string" ? { creatorId: creatorId as Id<"users"> } : {}),
    });
    if (!claim.ok) {
      const status = claim.reason === "in-progress" ? 202 : 409;
      return NextResponse.json({ ok: false, reason: claim.reason }, { status });
    }

    const work = await convex.query(api.levels.getFinalCheckWork, {
      key,
      gameId: gameId as Id<"games">,
    });
    let done = 0;
    let failed = 0;
    let next = 0;
    async function worker() {
      while (next < work.length) {
        const item = work[next++]!;
        try {
          const outcome = await runCheck({ ...item, final: true });
          if (outcome.ok) done++;
          else failed++;
        } catch (err) {
          failed++;
          console.error("[christmas/finalize] final check failed", err);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, work.length) }, worker));

    await convex.mutation(api.levels.completeFinalization, { key, gameId: gameId as Id<"games"> });
    return NextResponse.json({ ok: true, finalChecks: done, failed });
  } catch (err) {
    console.error("[christmas/finalize] failed", err);
    return NextResponse.json({ error: "Finalize failed" }, { status: 500 });
  }
}
