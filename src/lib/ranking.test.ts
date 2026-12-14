import { describe, expect, test } from "vitest";
import { levelPoints, nextBest, placeLabel, rankPlayers, type PlayerProgress } from "./ranking";

// 2. Points and ranking. Weights: Level 1 = 100, Level 2 = 150, Level 3 = 200.
function player(
  name: string,
  best: [number | null, number | null, number | null],
  lastImprovedAt = 0,
): PlayerProgress {
  return {
    playerId: name.toLowerCase(),
    name,
    lastImprovedAt,
    levels: [
      { order: 1, weight: 100, bestMatch: best[0] },
      { order: 2, weight: 150, bestMatch: best[1] },
      { order: 3, weight: 200, bestMatch: best[2] },
    ],
  };
}

describe("levelPoints", () => {
  test("best % times weight, rounded, plus 50 at 80% or more", () => {
    expect(levelPoints(92, 100)).toBe(142);
    expect(levelPoints(85, 150)).toBe(178); // 127.5 -> 128, + 50
    expect(levelPoints(79, 150)).toBe(119); // 118.5 -> 119, no bonus
    expect(levelPoints(80, 100)).toBe(130);
    expect(levelPoints(100, 200)).toBe(250);
    expect(levelPoints(null, 200)).toBe(0);
  });
});

describe("rankPlayers", () => {
  test("worked example: Ada 440, Linus 264, Grace 74, in that order", () => {
    const ranked = rankPlayers([
      player("Grace", [74, null, null], 300),
      player("Linus", [95, 79, null], 200),
      player("Ada", [92, 85, 60], 100),
    ]);
    expect(ranked.map((p) => [p.name, p.total, p.place])).toEqual([
      ["Ada", 440, 1],
      ["Linus", 264, 2],
      ["Grace", 74, 3],
    ]);
    expect(ranked[0]!.levelsCleared).toBe(2);
    expect(ranked[1]!.levels[2]!.unlocked).toBe(false);
  });

  test("nobody clears anything: the highest Level 1 % wins", () => {
    const ranked = rankPlayers([
      player("A", [41, null, null], 1),
      player("B", [77, null, null], 2),
      player("C", [12, null, null], 3),
    ]);
    expect(ranked.map((p) => p.name)).toEqual(["B", "A", "C"]);
    expect(ranked[0]!.total).toBe(77);
  });

  test("equal totals: whoever reached the total first ranks higher", () => {
    const ranked = rankPlayers([
      player("Late", [70, null, null], 5000),
      player("Early", [70, null, null], 1000),
    ]);
    expect(ranked.map((p) => [p.name, p.place, p.joint])).toEqual([
      ["Early", 1, false],
      ["Late", 2, false],
    ]);
  });

  test("equal totals at the same time share the place", () => {
    const ranked = rankPlayers([
      player("X", [90, null, null], 1000),
      player("Top", [95, 90, null], 500),
      player("Y", [90, null, null], 1000),
      player("Last", [10, null, null], 10),
    ]);
    expect(ranked.map((p) => [p.name, p.place, p.joint])).toEqual([
      ["Top", 1, false],
      ["X", 2, true],
      ["Y", 2, true],
      ["Last", 4, false],
    ]);
    expect(placeLabel(ranked[1]!)).toBe("Joint 2nd");
  });

  test("a worse check never lowers points", () => {
    let best: number | null = null;
    let lastTotal = 0;
    for (const match of [40, 72, 55, 88, 30, 0]) {
      best = nextBest(best, match);
      const total = rankPlayers([player("P", [best, null, null])])[0]!.total;
      expect(total).toBeGreaterThanOrEqual(lastTotal);
      lastTotal = total;
    }
    expect(best).toBe(88);
    expect(lastTotal).toBe(138);
  });

  test("scores on locked levels never count", () => {
    // Level 2 at 79% keeps Level 3 locked, so a Level 3 score is ignored.
    const [p] = rankPlayers([player("P", [95, 79, 90])]);
    expect(p!.total).toBe(95 + 50 + 119);
    expect(p!.levels[2]).toMatchObject({ unlocked: false, points: 0, bestMatch: null });
    // And Level 2 doesn't count while Level 1 is below 80%.
    const [q] = rankPlayers([player("Q", [60, 95, null])]);
    expect(q!.total).toBe(60);
  });
});
