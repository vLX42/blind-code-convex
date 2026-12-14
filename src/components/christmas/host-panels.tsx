"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

// Host-side pieces of the manage page for Christmas games.

/** Run the final checks and end the game (host may end early). */
export async function endChristmasGame(gameId: Id<"games">, creatorId?: Id<"users">) {
  const res = await fetch("/api/christmas/finalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameId, ...(creatorId ? { creatorId } : {}) }),
  });
  return res.json().catch(() => ({}));
}

/** Set up (or redo) the 3 levels: renders targets on the server. */
export async function seedChristmasLevels(gameId: Id<"games">, creatorId: Id<"users">) {
  const res = await fetch("/api/christmas/seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameId, creatorId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Setting up the levels failed");
  return data;
}

/** At 0:00 the host screen also asks for the final checks (runs once server-side). */
export function useFinalizeAtZero(gameId: Id<"games">, active: boolean, timeLeftMs: number | null) {
  const asked = useRef(false);
  useEffect(() => {
    if (!active || timeLeftMs !== 0 || asked.current) return;
    asked.current = true;
    const t = setTimeout(() => void endChristmasGame(gameId), 3000);
    return () => clearTimeout(t);
  }, [active, timeLeftMs, gameId]);
}

export function ChristmasLevelsPanel({
  gameId,
  creatorId,
  canChange,
}: {
  gameId: Id<"games">;
  creatorId?: Id<"users">;
  canChange: boolean;
}) {
  const levels = useQuery(api.levels.getLevels, { gameId });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const seed = async () => {
    if (!creatorId) return;
    setBusy(true);
    setError(null);
    try {
      await seedChristmasLevels(gameId, creatorId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="bg-[#0a0a12] border-4 border-[#f2c14e] p-6 mb-8 font-['Press_Start_2P']"
      style={{ boxShadow: "6px 6px 0 0 #a87a26" }}
      data-testid="christmas-levels-panel"
    >
      <div className="flex items-center justify-between gap-4 mb-4">
        <h2 className="text-sm text-[#f2c14e]">{">> Santa's Hidden Workshop"}</h2>
        {canChange && creatorId && (
          <button
            onClick={seed}
            disabled={busy}
            className="px-3 py-2 text-[8px] uppercase border-2 border-[#f2c14e] text-[#f2c14e] hover:bg-[#f2c14e] hover:text-[#0a0a12] disabled:opacity-50"
          >
            {busy ? "Setting up..." : levels && levels.length > 0 ? "Re-render levels" : "Set up levels"}
          </button>
        )}
      </div>
      <p className="text-[9px] text-gray-400 mb-4 leading-relaxed">
        3 levels, one shared clock. In each level half the code is hidden on the server. Players
        press Check to score against the target; 80% unlocks the next level. Most points wins.
      </p>
      {error && <p className="text-[9px] text-[#ff6b6b] mb-4">{error}</p>}
      {levels === undefined ? (
        <p className="text-[9px] text-gray-500">Loading...</p>
      ) : levels.length === 0 ? (
        <p className="text-[9px] text-[#ff6b6b]">No levels yet. Set them up before you start.</p>
      ) : (
        <div className="grid grid-cols-3 gap-4">
          {levels.map((l) => (
            <div key={l._id} className="text-[8px] text-gray-300">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={l.targetImageUrl} alt={l.title} className="w-full border-2 border-[#3a9364] mb-2" />
              <div className="text-[#f2c14e]">
                {l.order}. {l.title}
              </div>
              <div className="mt-1 text-gray-500">
                writes {l.playerWrites.toUpperCase()} · {l.weight} pts
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChristmasResultsLink({ shortCode }: { shortCode: string }) {
  return (
    <div
      className="bg-[#0a0a12] border-4 border-[#f2c14e] p-6 mb-8 font-['Press_Start_2P'] text-center"
      style={{ boxShadow: "6px 6px 0 0 #a87a26" }}
    >
      <p className="text-[10px] text-gray-300 mb-4">The points are in. Reveal the winner on the results screen.</p>
      <Link
        href={`/results/${shortCode}`}
        className="inline-block px-5 py-3 text-[10px] uppercase bg-[#f2c14e] text-[#0a0a12] hover:bg-white"
        style={{ boxShadow: "4px 4px 0 0 #a87a26" }}
      >
        Open results →
      </Link>
    </div>
  );
}
