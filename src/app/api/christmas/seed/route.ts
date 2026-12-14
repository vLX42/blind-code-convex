import { NextRequest, NextResponse } from "next/server";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { convexClient } from "@/server/convex";
import { seedLevelsForGame } from "@/server/seed";

// Host only: set up the 3 Christmas levels for a game. Reads the private
// CHRISTMAS_LEVELS_JSON, renders each target image from the reference
// solution, uploads it, and stores the levels (hidden halves in levelSecrets).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let body: { gameId?: unknown; creatorId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { gameId, creatorId } = body;
  if (typeof gameId !== "string" || typeof creatorId !== "string") {
    return NextResponse.json({ error: "gameId and creatorId are required" }, { status: 400 });
  }

  try {
    const convex = convexClient();
    const game = await convex.query(api.games.getGame, { gameId: gameId as Id<"games"> });
    if (!game) return NextResponse.json({ error: "Game not found" }, { status: 404 });
    if (game.creatorId !== creatorId) {
      return NextResponse.json({ error: "Only the creator can set up levels" }, { status: 403 });
    }

    const levels = await seedLevelsForGame(gameId as Id<"games">, creatorId as Id<"users">);
    return NextResponse.json({ ok: true, levels });
  } catch (err) {
    console.error("[christmas/seed] failed", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Seeding failed" },
      { status: 500 },
    );
  }
}
