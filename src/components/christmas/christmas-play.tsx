"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useMutation, useQuery } from "convex/react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAuth } from "@/app/components/providers";
import { Streak } from "@/components/streak/streak";
import { Confetti } from "@/components/participant/confetti";
import type { EditorProps } from "@/components/editor";
import { CHECK_COOLDOWN_MS, GRID_COLS, PASS_THRESHOLD } from "@/lib/christmas";
import { levelPoints, scorePlayer } from "@/lib/ranking";
import { Snow } from "./snow";

const Editor = dynamic<EditorProps>(
  () => import("@/components/editor").then((mod) => mod.Editor),
  { ssr: false, loading: () => <div className="p-6 text-[10px] text-gray-500">Loading editor...</div> },
);

const STREAK_TIMEOUT = 10 * 1000;
const POWER_MODE_ACTIVATION_THRESHOLD = 200;
const SAVE_DEBOUNCE_MS = 1200;
const GOLD = "#f2c14e";

interface CheckResult {
  match: number;
  best: number;
  passed: boolean;
  grid: number[];
  /** Your render from the last check (PNG data URL). */
  image?: string;
}

type TargetView = "target" | "mine" | "overlay";

function formatTime(ms: number | null) {
  if (ms === null) return "--:--";
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function ChristmasPlay({ code }: { code: string }) {
  const router = useRouter();
  const { user } = useAuth();

  const [guestPlayerId, setGuestPlayerId] = useState<Id<"players"> | null>(null);
  useEffect(() => {
    const stored = localStorage.getItem(`blindcode_player_${code}`);
    if (stored) setGuestPlayerId(stored as Id<"players">);
  }, [code]);

  const game = useQuery(api.games.getGameByShortCode, { shortCode: code });
  const playerByUser = useQuery(
    api.players.getPlayerByUserAndGame,
    game?._id && user?.id ? { userId: user.id as Id<"users">, gameId: game._id } : "skip",
  );
  const playerById = useQuery(
    api.players.getPlayerById,
    guestPlayerId && !user?.id ? { playerId: guestPlayerId } : "skip",
  );
  const player = playerByUser || playerById;
  const entry = useQuery(api.entries.getPlayerEntry, player?._id ? { playerId: player._id } : "skip");
  const levels = useQuery(api.levels.getLevels, game?._id ? { gameId: game._id } : "skip");
  const progress = useQuery(api.levels.getMyProgress, entry?._id ? { entryId: entry._id } : "skip");
  const saveLevelCode = useMutation(api.levels.saveLevelCode);

  // ----- Level state -----
  const [currentOrder, setCurrentOrder] = useState<number | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const codesRef = useRef<Record<string, string>>({});
  const dirtyRef = useRef<Set<string>>(new Set());
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // ----- Check state -----
  const [checking, setChecking] = useState(false);
  const [lastResult, setLastResult] = useState<Record<string, CheckResult>>({});
  const [cooldownUntil, setCooldownUntil] = useState<Record<string, number>>({});
  const [checkError, setCheckError] = useState<string | null>(null);
  const [showHotspots, setShowHotspots] = useState(true);
  const [targetView, setTargetView] = useState<TargetView>("overlay");
  const [cleared, setCleared] = useState<{ order: number; match: number; points: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // ----- Streak / power mode (as in classic) -----
  const [streak, setStreak] = useState(0);
  const [powerMode, setPowerMode] = useState(false);
  const streakTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const progressByLevel = useMemo(() => {
    const map = new Map<string, NonNullable<typeof progress>[number]>();
    for (const p of progress ?? []) map.set(p.levelId, p);
    return map;
  }, [progress]);

  const scored = useMemo(
    () =>
      scorePlayer({
        playerId: player?._id ?? "",
        name: player?.handle ?? "",
        levels: (levels ?? []).map((l) => ({
          order: l.order,
          weight: l.weight,
          bestMatch: progressByLevel.get(l._id)?.bestMatch ?? null,
        })),
      }),
    [levels, progressByLevel, player],
  );
  const levelState = (order: number) => scored.levels.find((l) => l.order === order);

  // Seed local code from the server once per level (keeps typing smooth).
  useEffect(() => {
    if (!levels || progress === undefined) return;
    setCodes((prev) => {
      const next = { ...prev };
      for (const l of levels) {
        if (next[l._id] === undefined) {
          next[l._id] = progressByLevel.get(l._id)?.code || l.starterCode || "";
        }
      }
      codesRef.current = next;
      return next;
    });
  }, [levels, progress, progressByLevel]);

  // Start on the furthest unlocked level.
  useEffect(() => {
    if (currentOrder !== null || !levels || progress === undefined || levels.length === 0) return;
    const unlocked = scored.levels.filter((l) => l.unlocked);
    const firstOpen = unlocked.find((l) => !l.cleared) ?? unlocked[unlocked.length - 1];
    setCurrentOrder(firstOpen?.order ?? 1);
  }, [currentOrder, levels, progress, scored]);

  const level = levels?.find((l) => l.order === currentOrder) ?? null;

  // ----- Saving -----
  const flushSave = useCallback(
    async (levelId: string) => {
      if (!entry?._id || !dirtyRef.current.has(levelId)) return;
      clearTimeout(saveTimers.current[levelId]);
      dirtyRef.current.delete(levelId);
      try {
        await saveLevelCode({
          entryId: entry._id,
          levelId: levelId as Id<"levels">,
          code: codesRef.current[levelId] ?? "",
        });
      } catch (e) {
        console.error("Save failed", e);
      }
    },
    [entry?._id, saveLevelCode],
  );
  const flushAll = useCallback(async () => {
    await Promise.all([...dirtyRef.current].map((id) => flushSave(id)));
  }, [flushSave]);

  const handleChange = useCallback(
    (value: string) => {
      if (!level) return;
      const id = level._id;
      codesRef.current = { ...codesRef.current, [id]: value };
      setCodes(codesRef.current);
      dirtyRef.current.add(id);
      clearTimeout(saveTimers.current[id]);
      saveTimers.current[id] = setTimeout(() => void flushSave(id), SAVE_DEBOUNCE_MS);

      setStreak((s) => {
        const n = s + 1;
        if (n >= POWER_MODE_ACTIVATION_THRESHOLD) setPowerMode(true);
        return n;
      });
      if (streakTimeoutRef.current) clearTimeout(streakTimeoutRef.current);
      streakTimeoutRef.current = setTimeout(() => {
        setStreak(0);
        setPowerMode(false);
      }, STREAK_TIMEOUT);
    },
    [level, flushSave],
  );

  const goToLevel = (order: number) => {
    const target = levelState(order);
    if (!target?.unlocked) return;
    if (level) void flushSave(level._id);
    setCleared(null);
    setCheckError(null);
    setCurrentOrder(order);
  };

  // ----- Clock -----
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const endsAt = game?.startedAt ? game.startedAt + game.durationMinutes * 60_000 : null;
  const timeRemaining = endsAt ? Math.max(0, endsAt - now) : null;
  const timeUp = timeRemaining === 0;

  // Timed hints: the server decides what's due; we re-ask every 15 s and keep
  // the last answer so the panel doesn't flicker while the next one loads.
  const hintTick = Math.floor(now / 15_000);
  const timedHintsLive = useQuery(
    api.levels.getTimedHints,
    entry?._id && level ? { entryId: entry._id, levelId: level._id, tick: hintTick } : "skip",
  );
  const timedHintsRef = useRef<{ levelId: string; hints: string[]; nextAt: number | null } | null>(null);
  if (timedHintsLive && level) timedHintsRef.current = { levelId: level._id, ...timedHintsLive };
  const timedHints = timedHintsRef.current?.levelId === level?._id ? timedHintsRef.current : null;
  const nextHintIn = timedHints?.nextAt ? Math.max(0, timedHints.nextAt - now) : null;

  // At 0:00: save everything, then ask the server to run the final checks.
  // The server runs them once, however many players ask.
  const finalizeRequested = useRef(false);
  useEffect(() => {
    if (!timeUp || !game?._id || game.status !== "active" || finalizeRequested.current) return;
    finalizeRequested.current = true;
    void (async () => {
      await flushAll();
      await new Promise((r) => setTimeout(r, 2500));
      await fetch("/api/christmas/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: game._id }),
      }).catch(() => undefined);
    })();
  }, [timeUp, game?._id, game?.status, flushAll]);

  // Follow the game: lobby -> lobby page, ended -> results.
  useEffect(() => {
    if (game?.status === "voting" || game?.status === "finished") router.push(`/results/${code}`);
    if (game?.status === "lobby" || game?.status === "draft") router.push(`/game/${code}`);
  }, [game?.status, code, router]);

  // ----- Check -----
  const cooldownLeft = level ? Math.max(0, (cooldownUntil[level._id] ?? 0) - now) : 0;
  const runCheck = async () => {
    if (!entry?._id || !level || checking || cooldownLeft > 0 || timeUp) return;
    const levelId = level._id;
    const wasCleared = levelState(level.order)?.cleared ?? false;
    setChecking(true);
    setCheckError(null);
    try {
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId: entry._id, levelId, code: codesRef.current[levelId] ?? "" }),
      });
      const data = await res.json();
      if (res.status === 429) {
        setCooldownUntil((c) => ({ ...c, [levelId]: Date.now() + (data.retryInMs ?? CHECK_COOLDOWN_MS) }));
        setCheckError("Easy, elf! One check every 10 seconds.");
      } else if (!res.ok) {
        setCheckError(data.error ?? "Check failed");
      } else {
        const result = data as CheckResult;
        setLastResult((r) => ({ ...r, [levelId]: result }));
        setCooldownUntil((c) => ({ ...c, [levelId]: Date.now() + CHECK_COOLDOWN_MS }));
        if (result.passed && !wasCleared) {
          setCleared({ order: level.order, match: result.best, points: levelPoints(result.best, level.weight) });
        }
      }
    } catch {
      setCheckError("Check failed, try again");
    } finally {
      setChecking(false);
    }
  };

  // ----- Render -----
  if (!game || !player || !entry || !levels || progress === undefined) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0a0a12] font-['Press_Start_2P']">
        <div className="text-sm text-[#4ade80] animate-pulse">Loading the workshop...</div>
      </div>
    );
  }
  if (levels.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0a0a12] font-['Press_Start_2P'] text-[10px] text-gray-400">
        The host hasn&apos;t set up the levels yet.
      </div>
    );
  }
  if (game.status !== "active" || !level) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0a0a12] font-['Press_Start_2P'] text-[10px] text-gray-400">
        Waiting for the game...
      </div>
    );
  }

  const mine = progressByLevel.get(level._id);
  const last = lastResult[level._id] ?? (mine?.lastMatch !== undefined
    ? { match: mine.lastMatch, best: mine.bestMatch ?? 0, passed: (mine.bestMatch ?? 0) >= PASS_THRESHOLD, grid: mine.lastGrid ?? [] }
    : null);
  const best = mine?.bestMatch ?? null;
  const next = levels.find((l) => l.order === level.order + 1);
  const hiddenHalf = level.playerWrites === "css" ? "HTML" : "CSS";

  return (
    <div
      className={`xmas-play h-screen flex flex-col bg-[#0a0a12] font-['Press_Start_2P'] relative overflow-hidden ${powerMode ? "power-mode" : ""}`}
      data-testid="christmas-play"
    >
      <Snow count={28} />
      <Streak streak={streak} powerMode={powerMode} />

      {/* Top bar: title, level stepper, timer */}
      <header className="relative z-10 flex items-center justify-between gap-4 px-4 py-3 border-b-4 border-[#3a9364] bg-[#0a0a12]">
        <div className="text-[11px] text-[#4ade80] whitespace-nowrap" style={{ textShadow: "2px 2px 0 #2d7a50" }}>
          Santa&apos;s Hidden Workshop
        </div>
        <nav className="flex gap-3" aria-label="Levels">
          {levels.map((l) => {
            const s = levelState(l.order);
            const isCurrent = l.order === level.order;
            const locked = !s?.unlocked;
            return (
              <button
                key={l._id}
                onClick={() => goToLevel(l.order)}
                disabled={locked}
                data-testid={`level-step-${l.order}`}
                className={`min-w-[150px] px-3 py-2 border-4 text-left transition ${
                  isCurrent
                    ? "border-[#f2c14e] bg-[#2a2310] text-[#f2c14e]"
                    : s?.cleared
                      ? "border-[#4ade80] bg-[#0f2a1c] text-[#4ade80] hover:bg-[#143823]"
                      : locked
                        ? "border-gray-700 bg-[#141420] text-gray-600 cursor-not-allowed"
                        : "border-[#3a9364] bg-[#101a14] text-gray-300 hover:border-[#4ade80]"
                }`}
                style={{ boxShadow: isCurrent ? `3px 3px 0 0 #a87a26` : "3px 3px 0 0 #000" }}
              >
                <div className="text-[8px] opacity-80">
                  {locked ? "🔒 " : s?.cleared ? "✓ " : ""}Level {l.order}
                </div>
                <div className="text-[9px] mt-1 truncate">
                  {locked ? "Locked" : s?.bestMatch != null ? `${l.title} · ${s.bestMatch}%` : l.title}
                </div>
              </button>
            );
          })}
        </nav>
        <div
          className={`text-xl px-3 py-2 border-4 bg-[#0a0a12] ${
            timeRemaining !== null && timeRemaining < 60_000 ? "text-[#ff6b6b] border-[#ff6b6b] animate-pulse" : "text-[#4ade80] border-[#3a9364]"
          }`}
          style={{ boxShadow: "3px 3px 0 0 #2d7a50" }}
          data-testid="play-timer"
        >
          {formatTime(timeRemaining)}
        </div>
      </header>

      <div className="relative z-10 flex flex-1 min-h-0">
        {/* Left: the blind editor */}
        <section className="flex-1 flex flex-col min-w-0">
          <div className="flex items-center justify-between gap-3 px-4 py-2 bg-[#11111c] border-b-2 border-[#252538]">
            <div className="text-[10px] text-[#f2c14e]">
              Level {level.order}: {level.title}
              <span className="text-gray-400">
                {" "}· write the {level.playerWrites.toUpperCase()}
                {level.visibleCode ? "" : ` · the ${hiddenHalf} is hidden`}
              </span>
            </div>
            {level.pacingMinutes ? (
              <div className="text-[8px] text-gray-500 whitespace-nowrap">Pace: about {level.pacingMinutes} min</div>
            ) : null}
          </div>
          {level.visibleCode && (
            <div className="max-h-[30%] overflow-auto bg-[#141420] border-b-4 border-[#3a9364] px-4 py-3">
              <div className="text-[8px] text-[#ff6b6b] mb-2">{">> The HTML (read-only)"}</div>
              <pre className="font-mono text-[13px] leading-relaxed text-[#cfe9d8] whitespace-pre-wrap">{level.visibleCode}</pre>
            </div>
          )}
          <div className="relative flex-1 min-h-0">
            <div className="absolute inset-0">
              <Editor
                key={level._id}
                mode={level.playerWrites}
                height="100%"
                className="opacity-80 overscroll-none"
                defaultValue={codes[level._id] ?? ""}
                onChange={handleChange}
              />
            </div>
          </div>
        </section>

        {/* Right: target, score, Check, hints, points */}
        <aside className="w-[396px] shrink-0 overflow-y-auto border-l-4 border-[#3a9364] bg-[#0a0a12]/95 p-4 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-[9px] text-[#ff6b6b]">{">> Target"}</div>
              <label className="flex items-center gap-2 text-[8px] text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showHotspots}
                  onChange={(e) => setShowHotspots(e.target.checked)}
                  className="accent-orange-500"
                />
                Hot spots
              </label>
            </div>
            <div className="relative aspect-[3/2] border-4 border-[#3a9364]" style={{ boxShadow: "4px 4px 0 0 #2d7a50" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={level.targetImageUrl} alt={`Target: ${level.title}`} className="absolute inset-0 w-full h-full" />
              {last?.image && targetView !== "target" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={last.image}
                  alt="Your render"
                  data-testid="my-render"
                  className="absolute inset-0 w-full h-full"
                  style={{ opacity: targetView === "overlay" ? 0.5 : 1 }}
                />
              )}
              {showHotspots && last && last.grid.length > 0 && (
                <div
                  className="absolute inset-0 grid"
                  style={{ gridTemplateColumns: `repeat(${GRID_COLS}, 1fr)` }}
                  data-testid="hotspots"
                >
                  {last.grid.map((v, i) => (
                    <div
                      key={i}
                      style={{
                        background: `rgba(255, 140, 26, ${Math.min(0.8, v * 0.9)})`,
                        outline: v > 0.05 ? "1px solid rgba(255,140,26,.5)" : undefined,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
            {last?.image && (
              <div className="flex gap-1 mt-2" data-testid="target-view">
                {(["target", "mine", "overlay"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setTargetView(v)}
                    className={`flex-1 text-[8px] py-1 border-2 ${
                      targetView === v ? "bg-[#3a9364] border-[#3a9364] text-white" : "border-gray-700 text-gray-400"
                    }`}
                  >
                    {v === "target" ? "Target" : v === "mine" ? "Mine" : "Overlay"}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Score */}
          <div className="bg-[#141420] border-2 border-[#3a9364] p-3" data-testid="score-panel">
            <div className="flex justify-between text-[9px] mb-2">
              <span className="text-gray-400">
                Last <span className="text-white text-[12px]" data-testid="last-match">{last ? `${last.match}%` : "--"}</span>
              </span>
              <span className="text-gray-400">
                Best <span className="text-[#f2c14e] text-[12px]" data-testid="best-match">{best != null ? `${best}%` : "--"}</span>
              </span>
            </div>
            <div className="relative h-4 bg-[#0a0a12] border-2 border-gray-700">
              <div
                className={`absolute inset-y-0 left-0 ${last && last.match >= PASS_THRESHOLD ? "bg-[#4ade80]" : "bg-[#ff6b6b]"}`}
                style={{ width: `${last?.match ?? 0}%` }}
              />
              {best != null && <div className="absolute inset-y-0 w-[3px] bg-[#f2c14e]" style={{ left: `calc(${best}% - 1px)` }} />}
              <div className="absolute -inset-y-1 w-[2px] bg-white" style={{ left: `${PASS_THRESHOLD}%` }} title="80% clears the level" />
            </div>
            <div className="text-[7px] text-gray-500 mt-1 text-right">80% clears the level</div>
          </div>

          <button
            onClick={runCheck}
            disabled={checking || cooldownLeft > 0 || timeUp}
            data-testid="check-button"
            className="w-full py-4 text-[12px] uppercase bg-[#3a9364] hover:bg-[#4ade80] hover:text-[#0a0a12] disabled:bg-[#252538] disabled:text-gray-500 transition"
            style={{ boxShadow: "4px 4px 0 0 #2d7a50" }}
          >
            {checking ? "Checking..." : timeUp ? "Time's up" : cooldownLeft > 0 ? `Check (${Math.ceil(cooldownLeft / 1000)}s)` : "Check"}
          </button>
          {checkError && <div className="text-[8px] text-[#ff6b6b]">{checkError}</div>}

          {(level.hints.length > 0 || timedHints) && (
            <div>
              <div className="text-[9px] text-[#ff6b6b] mb-2">{">> Hints"}</div>
              <div className="flex flex-wrap gap-2">
                {level.hints.map((h, i) => {
                  const hex = /#[0-9a-f]{6}\b/i.exec(h)?.[0];
                  return (
                    <span key={i} className="inline-flex items-center gap-1 text-[8px] text-gray-200 bg-[#1a1a2e] border border-[#3a9364] px-2 py-1">
                      {hex && <span className="inline-block w-2 h-2 border border-white/60" style={{ background: hex }} />}
                      {h}
                    </span>
                  );
                })}
              </div>
              {timedHints && timedHints.hints.length > 0 && (
                <div className="mt-2 space-y-1" data-testid="timed-hints">
                  {timedHints.hints.map((h, i) => (
                    <div key={i} className="text-[8px] leading-relaxed text-[#1a1a2e] bg-[#f2c14e] px-2 py-1">
                      ★ {h}
                    </div>
                  ))}
                </div>
              )}
              {nextHintIn !== null && !timeUp && (
                <div className="mt-2 text-[8px] text-[#f2c14e]" data-testid="next-hint">
                  Next hint in {formatTime(nextHintIn)}
                </div>
              )}
            </div>
          )}

          <div className="bg-[#141420] border-2 border-[#f2c14e] p-3" style={{ boxShadow: "3px 3px 0 0 #a87a26" }}>
            <div className="flex justify-between items-baseline">
              <span className="text-[9px] text-gray-400">Points so far</span>
              <span className="text-[18px] text-[#f2c14e]" data-testid="points-total">{scored.total}</span>
            </div>
            <div className="mt-2 space-y-1">
              {scored.levels.map((l) => (
                <div key={l.order} className="flex justify-between text-[8px] text-gray-400">
                  <span>Level {l.order}{l.cleared ? " ✓" : ""}</span>
                  <span>{l.unlocked ? `${l.points} / ${l.weight + 50}` : "locked"}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="text-[8px] text-[#4ade80] pt-1">
            <span className="text-[#ff6b6b]">&gt;</span> {player.handle}
          </div>
        </aside>
      </div>

      {/* Time's up */}
      {timeUp && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70">
          <div className="text-center p-8 border-4 border-[#f2c14e] bg-[#0a0a12]" style={{ boxShadow: "6px 6px 0 0 #a87a26" }}>
            <div className="text-xl text-[#f2c14e] mb-4">Time&apos;s up!</div>
            <div className="text-[10px] text-gray-300 animate-pulse">Santa is checking everyone&apos;s work...</div>
          </div>
        </div>
      )}

      {/* Level cleared */}
      <AnimatePresence>
        {cleared && (
          <motion.div
            className="absolute inset-0 z-50 flex items-center justify-center bg-black/60"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            data-testid="level-cleared"
          >
            <Confetti count={110} />
            <motion.div
              initial={{ scale: 0.6, y: 30 }}
              animate={{ scale: 1, y: 0 }}
              className="relative text-center p-10 border-4 bg-[#0a0a12]"
              style={{ borderColor: GOLD, boxShadow: "8px 8px 0 0 #a87a26" }}
            >
              <div className="text-[10px] text-[#4ade80] mb-3">Level {cleared.order}</div>
              <div className="text-2xl text-[#f2c14e] mb-6" style={{ textShadow: "3px 3px 0 #a87a26" }}>
                Level cleared!
              </div>
              <div className="text-[12px] text-white mb-2">{cleared.match}% match</div>
              <div className="text-[10px] text-[#4ade80] mb-8">+{cleared.points} points</div>
              <div className="flex gap-4 justify-center">
                <button
                  onClick={() => setCleared(null)}
                  className="px-4 py-3 text-[9px] uppercase border-2 border-gray-500 text-gray-300 hover:text-white"
                >
                  Keep improving
                </button>
                {next && (
                  <button
                    onClick={() => goToLevel(next.order)}
                    className="px-5 py-3 text-[10px] uppercase bg-[#f2c14e] text-[#0a0a12] hover:bg-white"
                    style={{ boxShadow: "4px 4px 0 0 #a87a26" }}
                    data-testid="next-level"
                  >
                    Level {next.order} →
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
