import "server-only";
import type { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CHRISTMAS_DURATION_MINUTES } from "@/lib/christmas";
import { rankPlayers } from "@/lib/ranking";
import { scriptedPlayerHalf, type ScriptedVersion } from "./calibration";
import { loadLevelConfig } from "./levels-config";
import { seedLevelsForGame } from "./seed";

// /api/simulate?mode=christmas&players=8: a scripted Christmas game. Every
// attempt goes through the real /api/render (render + score + store).
//
// The script makes one player clear Levels 1 and 2 and reach ~60% on Level 3
// (the expected winner), others stop on Level 1 or 2 at different scores, two
// tie on points, and nobody clears Level 3.

type Script = { handle: string; attempts: [ScriptedVersion?, ScriptedVersion?, ScriptedVersion?] };

const SCRIPT: Script[] = [
  { handle: "Ada", attempts: ["reference", "reference", "no-pot"] }, // winner, ~58% on L3
  { handle: "Linus", attempts: ["close", "no-ribbon-h"] },
  { handle: "Grace", attempts: ["reference", "oneWrong"] }, // bow outside the lid
  { handle: "Dennis", attempts: ["no-shine"] }, // ties with Margaret
  { handle: "Margaret", attempts: ["no-shine"] },
  { handle: "Alan", attempts: ["no-cap"] },
  { handle: "Katherine", attempts: ["oneWrong"] }, // flat bauble
  { handle: "Tim", attempts: ["no-string", "no-bow"] },
];

export const EXPECTED_WINNER = "Ada";

export async function simulateChristmas(opts: {
  convex: ConvexHttpClient;
  origin: string;
  players: number;
  advance: "active" | "results";
}) {
  const { convex: c, origin } = opts;
  const config = loadLevelConfig();

  const hostGithubId = `sim-host-${Date.now()}`;
  const hostId = (await c.mutation(api.auth.upsertUser, {
    githubId: hostGithubId,
    username: "SimHost",
  })) as Id<"users">;
  const gameId = (await c.mutation(api.games.createGame, {
    creatorId: hostId,
    title: "Santa's Hidden Workshop (simulated)",
    description: "Auto-generated Christmas game from /api/simulate",
    referenceImageUrl: "/templates/christmas/logo.svg",
    hexColors: [],
    durationMinutes: CHRISTMAS_DURATION_MINUTES,
    gameMode: "christmas",
  })) as Id<"games">;
  await seedLevelsForGame(gameId, hostId);
  await c.mutation(api.games.openLobby, { gameId, creatorId: hostId });

  const script = Array.from({ length: opts.players }, (_, i): Script => {
    const s = SCRIPT[i % SCRIPT.length]!;
    return i < SCRIPT.length ? s : { handle: `${s.handle}${i}`, attempts: [] };
  });
  const joined: { handle: string; playerId: Id<"players">; entryId: Id<"entries"> }[] = [];
  for (const s of script) {
    const playerId = (await c.mutation(api.players.joinGame, { gameId, handle: s.handle })) as Id<"players">;
    const entry = await c.query(api.entries.getPlayerEntry, { playerId });
    joined.push({ handle: s.handle, playerId, entryId: entry!._id });
  }
  await c.mutation(api.games.startGame, { gameId, creatorId: hostId });
  const levels = await c.query(api.levels.getLevels, { gameId });

  // One level at a time, players in order, so ties are reached in a fixed order.
  const attempts: { handle: string; level: number; version: string; match: number; best: number }[] = [];
  for (let li = 0; li < 3; li++) {
    const level = levels.find((l) => l.order === li + 1);
    const lc = config.find((l) => l.order === li + 1);
    if (!level || !lc) continue;
    for (let pi = 0; pi < script.length; pi++) {
      const version = script[pi]!.attempts[li];
      if (!version) continue;
      const res = await fetch(`${origin}/api/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entryId: joined[pi]!.entryId,
          levelId: level._id,
          code: scriptedPlayerHalf(lc, version),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`${script[pi]!.handle} L${li + 1} ${version}: ${res.status} ${data.error}`);
      attempts.push({ handle: script[pi]!.handle, level: li + 1, version, match: data.match, best: data.best });
    }
  }

  if (opts.advance === "results") {
    const res = await fetch(`${origin}/api/christmas/finalize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId, creatorId: hostId }),
    });
    if (!res.ok) throw new Error(`finalize: ${res.status}`);
  }

  const [game, progress] = await Promise.all([
    c.query(api.games.getGame, { gameId }),
    c.query(api.levels.getGameProgress, { gameId }),
  ]);
  const ranked = rankPlayers(
    progress.players.map((p) => ({
      playerId: p.playerId,
      name: p.name,
      lastImprovedAt: p.lastImprovedAt,
      levels: p.levels,
    })),
  );

  const shortCode = game?.shortCode;
  return {
    ok: true,
    mode: "christmas",
    game: { id: gameId, shortCode, status: game?.status },
    // Lets a test act as the host (the app keeps the user in localStorage).
    host: { id: hostId, githubId: hostGithubId, username: "SimHost" },
    players: joined,
    attempts,
    standings: ranked.map((p) => ({
      place: p.place,
      joint: p.joint,
      name: p.name,
      total: p.total,
      levelsCleared: p.levelsCleared,
      best: p.levels.map((l) => l.bestMatch),
    })),
    expectedWinner: EXPECTED_WINNER,
    links: {
      manage: `${origin}/game/manage/${gameId}`,
      results: shortCode ? `${origin}/results/${shortCode}` : null,
      play: shortCode ? `${origin}/play/${shortCode}` : null,
    },
  };
}
