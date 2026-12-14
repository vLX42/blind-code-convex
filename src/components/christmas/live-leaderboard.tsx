"use client";

import { useState } from "react";
import { motion, LayoutGroup } from "framer-motion";
import type { Id } from "../../../convex/_generated/dataModel";
import type { RankedLevel } from "@/lib/ranking";
import { ordinal } from "@/lib/ranking";
import { useRanking } from "./use-ranking";
import { Snow } from "./snow";

// Host live leaderboard for the big TV: one row per player, sorted by
// rankPlayers, rows animate when the order changes, leader in gold.

function formatClock(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function Pip({ level, big }: { level: RankedLevel; big: boolean }) {
  const size = big ? "w-[92px] h-[56px] text-[16px]" : "w-[64px] h-[40px] text-[11px]";
  if (!level.unlocked) {
    return (
      <div className={`${size} flex items-center justify-center border-4 border-gray-700 bg-[#1b1b26] text-gray-600`} title={`Level ${level.order}: locked`}>
        🔒
      </div>
    );
  }
  if (level.cleared) {
    return (
      <div className={`${size} flex items-center justify-center border-4 border-[#4ade80] bg-[#4ade80] text-[#0a0a12]`} title={`Level ${level.order}: cleared at ${level.bestMatch}%`}>
        ✓{level.bestMatch}
      </div>
    );
  }
  return (
    <div className={`${size} flex items-center justify-center border-4 border-[#3a9364] bg-[#0f2a1c] text-[#4ade80]`} title={`Level ${level.order}: in progress`}>
      {level.bestMatch != null ? `${level.bestMatch}%` : "--"}
    </div>
  );
}

export function LiveLeaderboard({ gameId, timeLeftMs }: { gameId: Id<"games">; timeLeftMs: number | null }) {
  const { ranked } = useRanking(gameId);
  const [tv, setTv] = useState(false);
  const leaderTotal = ranked?.[0]?.total ?? 0;

  const board = (
    <div
      className={`overflow-hidden bg-[#0a0a12] border-4 border-[#f2c14e] font-['Press_Start_2P'] ${tv ? "fixed inset-0 z-[100] p-10 overflow-y-auto" : "relative p-6 mb-8"}`}
      style={tv ? undefined : { boxShadow: "6px 6px 0 0 #a87a26" }}
      data-testid="live-leaderboard"
    >
      <Snow count={tv ? 40 : 18} />
      <div className="relative z-10 flex items-start justify-between gap-6 mb-6">
        <div>
          <h2 className={`${tv ? "text-2xl" : "text-sm"} text-[#f2c14e]`} style={{ textShadow: "3px 3px 0 #a87a26" }}>
            Santa&apos;s Leaderboard
          </h2>
          <p className="text-[9px] text-gray-400 mt-3">80% clears a level · points = best % × level + 50 per clear</p>
        </div>
        <div className="flex items-start gap-4">
          <button
            onClick={() => setTv((v) => !v)}
            className="text-[8px] uppercase px-3 py-2 border-2 border-gray-600 text-gray-300 hover:text-white"
          >
            {tv ? "Exit TV" : "TV mode"}
          </button>
          {timeLeftMs !== null && (
            <div
              className={`leading-none px-4 py-3 border-4 ${timeLeftMs < 60_000 ? "text-[#ff6b6b] border-[#ff6b6b] animate-pulse" : "text-[#4ade80] border-[#3a9364]"}`}
              style={{ fontSize: tv ? "clamp(48px, 7vw, 96px)" : "40px", boxShadow: "4px 4px 0 0 #2d7a50" }}
              data-testid="leaderboard-timer"
            >
              {formatClock(timeLeftMs)}
            </div>
          )}
        </div>
      </div>

      {!ranked || ranked.length === 0 ? (
        <p className="relative z-10 text-[10px] text-gray-500">No players yet.</p>
      ) : (
        <LayoutGroup>
          <ol className="relative z-10 space-y-3">
            {ranked.map((p) => {
              const leader = p.place === 1 && p.total > 0 && p.total === leaderTotal;
              return (
                <motion.li
                  layout
                  key={p.playerId}
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                  data-testid="leaderboard-row"
                  data-player={p.name}
                  data-total={p.total}
                  className={`flex items-center gap-5 border-4 px-5 ${tv ? "py-4" : "py-3"} ${
                    leader ? "border-[#f2c14e] bg-[#f2c14e] text-[#0a0a12]" : "border-[#3a9364] bg-[#141420] text-white"
                  }`}
                  style={{ boxShadow: leader ? "5px 5px 0 0 #a87a26" : "4px 4px 0 0 #000" }}
                >
                  <span className={`${tv ? "text-[28px] w-40" : "text-[18px] w-28"} shrink-0 whitespace-nowrap`}>
                    {leader ? "★ " : ""}{ordinal(p.place)}
                  </span>
                  <span className={`${tv ? "text-[30px]" : "text-[18px]"} flex-1 min-w-0 truncate`}>{p.name}</span>
                  <span className="flex gap-2 shrink-0">
                    {p.levels.map((l) => (
                      <Pip key={l.order} level={l} big={tv} />
                    ))}
                  </span>
                  <span className={`${tv ? "text-[52px] w-56" : "text-[32px] w-36"} text-right shrink-0 tabular-nums`} data-testid="leaderboard-total">
                    {p.total}
                  </span>
                </motion.li>
              );
            })}
          </ol>
        </LayoutGroup>
      )}
    </div>
  );
  return board;
}
