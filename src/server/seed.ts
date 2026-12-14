import "server-only";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { convexClient, renderServerKey } from "./convex";
import { loadLevelConfig, otherHalf } from "./levels-config";
import { buildDocument, renderDocument } from "./render";
import { uploadTarget } from "./targets";

/**
 * Set up the Christmas levels of a game from the private CHRISTMAS_LEVELS_JSON:
 * render each target from the reference solution, upload it, and store the
 * levels in Convex (hidden halves in levelSecrets). Convex checks the creator.
 */
export async function seedLevelsForGame(gameId: Id<"games">, creatorId: Id<"users">) {
  const config = loadLevelConfig();
  const levels = [];
  for (const l of config) {
    const png = await renderDocument(buildDocument({ html: l.html, css: l.css, background: l.background }));
    const targetImageUrl = await uploadTarget(png, `christmas-level-${l.order}`);
    levels.push({
      order: l.order,
      title: l.title,
      playerWrites: l.playerWrites,
      visibleCode: l.hidden ? "" : otherHalf(l),
      hiddenCode: l.hidden ? otherHalf(l) : "",
      starterCode: l.starterCode ?? "",
      hints: l.hints ?? [],
      background: l.background,
      targetImageUrl,
      weight: l.weight,
      pacingMinutes: l.pacingMinutes,
      timedHints: l.timedHints ?? [],
    });
  }
  await convexClient().mutation(api.levels.seedChristmasLevels, {
    key: renderServerKey(),
    gameId,
    creatorId,
    levels,
  });
  return levels.length;
}
