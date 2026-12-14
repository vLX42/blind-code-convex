// Shared constants for the Christmas mode ("Santa's Hidden Workshop").
// Safe to import from the client, the server and Convex: no level content here.
// The level solutions live only in the CHRISTMAS_LEVELS_JSON env var.

/** A best score at or above this (whole %) clears a level and unlocks the next. */
export const PASS_THRESHOLD = 80;

/** Bonus points for every cleared level. */
export const CLEAR_BONUS = 50;

/** A player can check once every 10 s per level. */
export const CHECK_COOLDOWN_MS = 10_000;

/** Game length for Christmas games. */
export const CHRISTMAS_DURATION_MINUTES = 20;

/** Render size of every level. */
export const RENDER_WIDTH = 600;
export const RENDER_HEIGHT = 400;

/** Hot-spot grid returned by Check. */
export const GRID_COLS = 8;
export const GRID_ROWS = 6;

/** Max size of the player's half. */
export const MAX_CODE_BYTES = 20 * 1024;

export type GameMode = "classic" | "christmas";
export type PlayerWrites = "html" | "css";

/** Treat a missing gameMode as classic. */
export function gameModeOf(game: { gameMode?: GameMode | null } | null | undefined): GameMode {
  return game?.gameMode === "christmas" ? "christmas" : "classic";
}
