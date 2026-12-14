import { CLEAR_BONUS, PASS_THRESHOLD } from "./christmas";

// Points and ranking for Christmas games. Pure functions: the host
// leaderboard, the results page and the tests all go through rankPlayers, so
// they always agree.

export interface LevelProgressInput {
  /** 1-based level order. */
  order: number;
  /** Points at 100% for this level. */
  weight: number;
  /** Best whole % so far (0-100). Missing = never checked. */
  bestMatch?: number | null;
}

export interface PlayerProgress {
  playerId: string;
  name: string;
  /** One row per level the game has, in any order. */
  levels: LevelProgressInput[];
  /** When this player last improved any best score (ms). Ties go to the earlier one. */
  lastImprovedAt?: number | null;
}

export interface RankedLevel {
  order: number;
  weight: number;
  bestMatch: number | null;
  unlocked: boolean;
  cleared: boolean;
  points: number;
}

export interface RankedPlayer {
  playerId: string;
  name: string;
  total: number;
  levelsCleared: number;
  levels: RankedLevel[];
  lastImprovedAt: number | null;
  /** 1-based place. Shared places repeat (1, 1, 3). */
  place: number;
  /** True when another player has the same place. */
  joint: boolean;
}

/** round(best% / 100 * weight) + 50 if best% >= 80. */
export function levelPoints(bestMatch: number | null | undefined, weight: number): number {
  if (bestMatch == null || !Number.isFinite(bestMatch)) return 0;
  const best = Math.max(0, Math.min(100, bestMatch));
  const base = Math.round((best / 100) * weight);
  return base + (best >= PASS_THRESHOLD ? CLEAR_BONUS : 0);
}

/** Only the best check per level counts: a worse check never lowers it. */
export function nextBest(prevBest: number | null | undefined, match: number): number {
  return prevBest == null ? match : Math.max(prevBest, match);
}

export function isCleared(bestMatch: number | null | undefined): boolean {
  return bestMatch != null && bestMatch >= PASS_THRESHOLD;
}

/** Score one player's levels: only unlocked levels can earn points. */
export function scorePlayer(p: PlayerProgress): Omit<RankedPlayer, "place" | "joint"> {
  const sorted = [...p.levels].sort((a, b) => a.order - b.order);
  let unlocked = true; // level 1 is always unlocked
  let total = 0;
  let levelsCleared = 0;
  const levels: RankedLevel[] = sorted.map((l) => {
    const best = l.bestMatch ?? null;
    const isUnlocked = unlocked;
    const cleared = isUnlocked && isCleared(best);
    const points = isUnlocked ? levelPoints(best, l.weight) : 0;
    total += points;
    if (cleared) levelsCleared++;
    // The next level opens only when this one is cleared.
    unlocked = cleared;
    return {
      order: l.order,
      weight: l.weight,
      bestMatch: isUnlocked ? best : null,
      unlocked: isUnlocked,
      cleared,
      points,
    };
  });
  return {
    playerId: p.playerId,
    name: p.name,
    total,
    levelsCleared,
    levels,
    lastImprovedAt: p.lastImprovedAt ?? null,
  };
}

/**
 * Rank players: total points, highest first. A tie goes to whoever reached
 * that total first (earlier lastImprovedAt). Same time too: shared place.
 */
export function rankPlayers(progress: PlayerProgress[]): RankedPlayer[] {
  const scored = progress.map(scorePlayer);
  const reachedAt = (p: { lastImprovedAt: number | null }) =>
    p.lastImprovedAt ?? Number.POSITIVE_INFINITY;
  scored.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    const ta = reachedAt(a);
    const tb = reachedAt(b);
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name);
  });

  const ranked: RankedPlayer[] = [];
  scored.forEach((p, i) => {
    const prev = ranked[i - 1];
    const sameAsPrev =
      prev !== undefined && prev.total === p.total && reachedAt(prev) === reachedAt(p);
    ranked.push({ ...p, place: sameAsPrev ? prev.place : i + 1, joint: false });
  });
  for (const p of ranked) {
    p.joint = ranked.some((o) => o !== p && o.place === p.place);
  }
  return ranked;
}

/** "1st", "2nd", "3rd", "4th", ... */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** "1st" or "Joint 1st". */
export function placeLabel(p: Pick<RankedPlayer, "place" | "joint">): string {
  return `${p.joint ? "Joint " : ""}${ordinal(p.place)}`;
}
