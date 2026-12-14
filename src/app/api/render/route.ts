import { NextRequest, NextResponse } from "next/server";
import type { Id } from "../../../../convex/_generated/dataModel";
import { runCheck } from "@/server/check";

// Check endpoint for Christmas games. The play page POSTs the player's half;
// we join it with the hidden half on the server, render it in headless
// Chromium, score it and return only numbers: { match, best, passed, grid }.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export async function POST(req: NextRequest) {
  let body: { entryId?: unknown; levelId?: unknown; code?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { entryId, levelId, code } = body;
  if (typeof entryId !== "string" || typeof levelId !== "string" || typeof code !== "string") {
    return NextResponse.json({ error: "entryId, levelId and code are required" }, { status: 400 });
  }

  try {
    const outcome = await runCheck({
      entryId: entryId as Id<"entries">,
      levelId: levelId as Id<"levels">,
      code,
    });
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error, retryInMs: outcome.retryInMs },
        { status: outcome.status },
      );
    }
    return NextResponse.json(outcome.result);
  } catch (err) {
    console.error("[render] check failed", err);
    return NextResponse.json({ error: "Check failed, try again" }, { status: 500 });
  }
}
