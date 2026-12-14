"use client";

import { useMemo } from "react";
import { useMutation, useQuery } from "convex/react";
import { motion } from "framer-motion";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Confetti } from "@/components/participant/confetti";
import { buildLevelDocument } from "@/lib/level-document";
import { placeLabel, type RankedPlayer } from "@/lib/ranking";
import { useRanking } from "./use-ranking";
import { Snow } from "./snow";

// Results for a Christmas game. The host steps through the reveal (synced via
// game.revealStep): 3rd, then 2nd, then the winner. Once the winner is out:
// a full-width gold winner card, the podium, the full table, and for each
// level the hidden half next to the top three renders.

const GOLD = "#f2c14e";

interface Props {
  gameId: Id<"games">;
  status: string;
  revealStep: number;
  isHost: boolean;
  userId?: Id<"users">;
}

function levelsLabel(p: RankedPlayer, total: number) {
  return `${p.levelsCleared} of ${total} level${total === 1 ? "" : "s"}`;
}

/** A level render, scaled down from 600 x 400. Sandboxed: no scripts. */
function LevelRender({ doc, width }: { doc: string; width: number }) {
  const scale = width / 600;
  return (
    <div className="relative overflow-hidden border-2 border-[#3a9364]" style={{ width, height: 400 * scale }}>
      <iframe
        srcDoc={doc}
        sandbox=""
        title="render"
        className="absolute left-0 top-0 border-0 pointer-events-none"
        style={{ width: 600, height: 400, transform: `scale(${scale})`, transformOrigin: "0 0" }}
      />
    </div>
  );
}

function WinnerCard({ p, levelCount }: { p: RankedPlayer; levelCount: number }) {
  return (
    <motion.div
      initial={{ scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 18 }}
      className="w-full text-center px-6 py-10 border-4"
      style={{ background: GOLD, borderColor: "#fff3c4", color: "#0a0a12", boxShadow: "10px 10px 0 0 #a87a26" }}
      data-testid="winner-card"
    >
      <div className="text-[28px] tracking-widest mb-6" data-testid="winner-label">
        ★ WINNER ★{p.joint ? <span className="block text-[14px] mt-3">{placeLabel(p)}</span> : null}
      </div>
      <div
        className="break-words leading-tight mb-8"
        style={{ fontSize: "clamp(64px, 7vw, 104px)", textShadow: "5px 5px 0 #a87a26" }}
        data-testid="winner-name"
      >
        {p.name}
      </div>
      <div className="flex flex-wrap justify-center gap-10 text-[20px]">
        <span data-testid="winner-total">{p.total} points</span>
        <span data-testid="winner-levels">{levelsLabel(p, levelCount)}</span>
      </div>
    </motion.div>
  );
}

function PodiumCard({ p, levelCount, height }: { p: RankedPlayer; levelCount: number; height: number }) {
  const silver = p.place === 2;
  const color = silver ? "#c0c0c0" : "#cd7f32";
  return (
    <motion.div
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className="flex-1 max-w-[340px] flex flex-col"
      data-testid="podium-card"
      data-player={p.name}
    >
      <div className="text-center mb-3">
        <div className="text-[18px] text-white break-words">{p.name}</div>
        <div className="text-[10px] text-gray-300 mt-2">
          {p.total} points · {levelsLabel(p, levelCount)}
        </div>
      </div>
      <div
        className="flex items-start justify-center pt-4 text-[22px] text-[#0a0a12] border-4"
        style={{ height, background: color, borderColor: "#ffffff55", boxShadow: "5px 5px 0 0 #000" }}
      >
        {placeLabel(p)}
      </div>
    </motion.div>
  );
}

export function ChristmasResults({ gameId, status, revealStep, isHost, userId }: Props) {
  const { ranked, levels, entries } = useRanking(gameId);
  const reveal = useQuery(api.levels.getLevelReveal, { gameId });
  const setRevealStep = useMutation(api.games.setRevealStep);
  const finishGame = useMutation(api.games.finishGame);

  // Reveal groups: places 1-3 grouped by place, revealed from 3rd up.
  const groups = useMemo(() => {
    const top = (ranked ?? []).filter((p) => p.place <= 3);
    const byPlace = new Map<number, RankedPlayer[]>();
    for (const p of top) byPlace.set(p.place, [...(byPlace.get(p.place) ?? []), p]);
    return [...byPlace.entries()].sort((a, b) => b[0] - a[0]).map(([, ps]) => ps);
  }, [ranked]);

  const finished = status === "finished";
  const shown = finished ? groups.length : Math.min(revealStep, groups.length);
  const winnerOut = groups.length > 0 && shown >= groups.length;
  const levelCount = levels?.length ?? 3;
  const nameByEntry = useMemo(() => new Map((entries ?? []).map((e) => [e.entryId, e.name])), [entries]);

  const advance = (step: number) => {
    if (!userId) return;
    void setRevealStep({ gameId, creatorId: userId, step });
  };

  if (!ranked || !levels) {
    return <div className="text-[10px] text-gray-400 animate-pulse font-['Press_Start_2P']">Counting the points...</div>;
  }
  if (ranked.length === 0) {
    return <div className="text-[10px] text-gray-400 font-['Press_Start_2P']">Nobody played this time.</div>;
  }

  const winners = groups[groups.length - 1] ?? [];
  const nextGroup = groups[shown];
  const nextLabel = nextGroup
    ? shown === groups.length - 1
      ? "Reveal the winner"
      : `Reveal ${placeLabel(nextGroup[0]!)}`
    : null;
  const revealedOthers = groups.slice(0, shown).filter((g) => g !== winners).flat();
  const podium = winnerOut ? ranked.filter((p) => p.place > 1 && p.place <= 3) : revealedOthers;

  return (
    <div className="relative font-['Press_Start_2P']" data-testid="christmas-results">
      <Snow count={30} />
      {winnerOut && <Confetti count={140} />}

      {/* Host controls */}
      {isHost && (
        <div className="relative z-10 flex flex-wrap items-center justify-end gap-3 mb-6">
          {nextLabel && (
            <button
              onClick={() => advance(shown + 1)}
              className="px-5 py-3 text-[10px] uppercase bg-[#f2c14e] text-[#0a0a12] hover:bg-white"
              style={{ boxShadow: "4px 4px 0 0 #a87a26" }}
              data-testid="reveal-next"
            >
              {shown === 0 ? "Start the reveal" : nextLabel} →
            </button>
          )}
          {winnerOut && !finished && (
            <button
              onClick={() => userId && void finishGame({ gameId, creatorId: userId })}
              className="px-4 py-3 text-[9px] uppercase border-2 border-gray-500 text-gray-300 hover:text-white"
            >
              Finish game
            </button>
          )}
        </div>
      )}

      {/* Before the winner: anticipation + whoever is revealed so far */}
      {!winnerOut && (
        <div className="relative z-10 min-h-[50vh] flex flex-col items-center justify-center gap-10 py-10">
          <motion.div
            animate={{ scale: [1, 1.12, 1], rotate: [0, -6, 6, 0] }}
            transition={{ duration: 1.1, repeat: Infinity }}
            className="text-6xl"
          >
            🎅
          </motion.div>
          <h2 className="text-lg text-[#f2c14e] text-center" style={{ textShadow: "3px 3px 0 #a87a26" }}>
            {shown === 0 ? "Santa is counting the points..." : "And the winner is..."}
          </h2>
          {!isHost && <p className="text-[9px] text-gray-400">The host is revealing the podium</p>}
          {podium.length > 0 && (
            <div className="w-full flex items-end justify-center gap-6">
              {podium.map((p) => (
                <PodiumCard key={p.playerId} p={p} levelCount={levelCount} height={p.place === 2 ? 150 : 110} />
              ))}
            </div>
          )}
        </div>
      )}

      {winnerOut && (
        <div className="relative z-10 space-y-12">
          <div className="space-y-6">
            {winners.map((p) => (
              <WinnerCard key={p.playerId} p={p} levelCount={levelCount} />
            ))}
          </div>

          {podium.length > 0 && (
            <div className="flex items-end justify-center gap-6" data-testid="podium">
              {[...podium]
                .sort((a, b) => a.place - b.place)
                .map((p) => (
                  <PodiumCard key={p.playerId} p={p} levelCount={levelCount} height={p.place === 2 ? 150 : 110} />
                ))}
            </div>
          )}

          {/* Full table */}
          <div className="bg-[#0a0a12] border-4 border-[#3a9364] p-4 overflow-x-auto" style={{ boxShadow: "6px 6px 0 0 #2d7a50" }}>
            <table className="w-full text-[10px]" data-testid="results-table">
              <thead>
                <tr className="text-[#ff6b6b] text-left">
                  <th className="p-2">Place</th>
                  <th className="p-2">Name</th>
                  {levels.map((l) => (
                    <th key={l._id} className="p-2 text-right">L{l.order}</th>
                  ))}
                  <th className="p-2 text-right">Cleared</th>
                  <th className="p-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((p) => (
                  <tr
                    key={p.playerId}
                    className={`border-t-2 border-[#252538] ${p.place === 1 ? "text-[#f2c14e]" : "text-gray-200"}`}
                    data-testid="results-row"
                    data-player={p.name}
                  >
                    <td className="p-2 whitespace-nowrap">{placeLabel(p)}</td>
                    <td className="p-2">{p.name}</td>
                    {p.levels.map((l) => (
                      <td key={l.order} className="p-2 text-right">
                        {l.unlocked ? (l.bestMatch != null ? `${l.bestMatch}%` : "--") : "🔒"}
                      </td>
                    ))}
                    <td className="p-2 text-right">{p.levelsCleared}</td>
                    <td className="p-2 text-right">{p.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Each level: the hidden half and the top three renders */}
          {reveal?.map((lvl) => {
            const top = lvl.entries.filter((e) => e.code.trim()).sort((a, b) => b.bestMatch - a.bestMatch).slice(0, 3);
            return (
              <section
                key={lvl.levelId}
                className="bg-[#0a0a12] border-4 border-[#3a9364] p-5"
                style={{ boxShadow: "6px 6px 0 0 #2d7a50" }}
              >
                <h3 className="text-[12px] text-[#f2c14e] mb-4">
                  Level {lvl.order}: {lvl.title}
                </h3>
                {/* Renders on top, the code under them at full width (side by side,
                    four 240px renders squeezed the code to one word per line). */}
                <div className="flex flex-col-reverse gap-6">
                  <div className="min-w-0">
                    <div className="text-[8px] text-[#ff6b6b] mb-2">
                      {">> "}
                      {lvl.playerWrites === "css" ? "The HTML" : "The CSS"} {lvl.order === 1 ? "(shown)" : "(was hidden)"}
                    </div>
                    <pre className="font-mono text-[12px] leading-relaxed text-[#cfe9d8] bg-[#141420] p-3 overflow-auto max-h-[360px] whitespace-pre-wrap">
                      {lvl.serverCode}
                    </pre>
                  </div>
                  <div className="flex flex-wrap gap-4 items-start">
                    <div>
                      <div className="text-[8px] text-gray-400 mb-2">Target</div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={lvl.targetImageUrl} alt="Target" width={240} height={160} className="border-2 border-[#f2c14e]" />
                    </div>
                    {top.map((e, i) => (
                      <div key={e.entryId}>
                        <div className="text-[8px] text-gray-300 mb-2 truncate max-w-[240px]">
                          {i + 1}. {nameByEntry.get(e.entryId) ?? "?"} · {e.bestMatch}%
                        </div>
                        <LevelRender
                          width={240}
                          doc={(() => {
                            try {
                              return buildLevelDocument({
                                playerWrites: lvl.playerWrites,
                                playerCode: e.code,
                                serverCode: lvl.serverCode,
                                background: lvl.background,
                              });
                            } catch {
                              return "";
                            }
                          })()}
                        />
                      </div>
                    ))}
                    {top.length === 0 && <div className="text-[8px] text-gray-500">Nobody reached this level.</div>}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
