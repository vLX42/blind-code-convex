"use client";

import { useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { rankPlayers, type RankedPlayer } from "@/lib/ranking";

/** Live ranking for a Christmas game: always through rankPlayers. */
export function useRanking(gameId: Id<"games"> | undefined) {
  const data = useQuery(api.levels.getGameProgress, gameId ? { gameId } : "skip");
  const ranked: RankedPlayer[] | undefined = useMemo(
    () =>
      data
        ? rankPlayers(
            data.players.map((p) => ({
              playerId: p.playerId,
              name: p.name,
              lastImprovedAt: p.lastImprovedAt,
              levels: p.levels,
            })),
          )
        : undefined,
    [data],
  );
  const checksByPlayer = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of data?.players ?? []) {
      m.set(p.playerId, p.levels.reduce((n, l) => n + l.checks, 0));
    }
    return m;
  }, [data]);
  return { levels: data?.levels, ranked, checksByPlayer, entries: data?.players };
}
