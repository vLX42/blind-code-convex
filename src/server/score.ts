import "server-only";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { GRID_COLS, GRID_ROWS } from "@/lib/christmas";

// Score a rendered PNG against a level's target PNG.
//
// 1. Only pixels that differ from the background colour in either image count
//    (the union mask), so empty background never inflates the score.
// 2. pixelmatch (threshold 0.1) finds the pixels that differ at the same spot.
//    Anti-aliasing is counted: its AA heuristic also skips smooth gradients
//    and shadows, which let an empty Level 1 score 23%.
// 3. A differing pixel whose colours both appear within SHIFT_TOLERANCE_PX in
//    the other image is a near miss (the part is there, a few px off).
//    Anything else is wrong (a part missing, misplaced or the wrong colour).
// 4. match = (1 - wrongShare ^ 0.4) * (1 - 0.5 * nearShare)
//
// Why not the plain 1 - different / mask: a correct tree shifted 4 px scored
// 87% while the same tree with all 7 lights missing scored 97%, so no
// threshold could separate "clearly right" from "a part wrong". See the
// calibration test for the numbers.

export const PIXELMATCH_THRESHOLD = 0.1;
/** A part up to this many px off counts as a near miss, not wrong. */
export const SHIFT_TOLERANCE_PX = 5;
/** < 1 so a small missing part (7 tree lights = 3% of pixels) costs ~25 points. */
export const WRONG_EXPONENT = 0.4;
/** A near-miss pixel costs half of a pixel's share. */
export const NEAR_MISS_WEIGHT = 0.5;

export interface ScoreResult {
  /** Whole percent 0-100. */
  match: number;
  /** GRID_ROWS x GRID_COLS cells, row-major, each 0-1: (wrong + 0.5 * near) / the cell's mask. */
  grid: number[];
  pixelsInMask: number;
  /** Differing pixels with no match nearby. */
  wrongInMask: number;
  /** Differing pixels with a match within SHIFT_TOLERANCE_PX. */
  nearInMask: number;
}

export interface Image {
  width: number;
  height: number;
  data: Uint8Array;
}

export function decodePng(buf: Buffer | Uint8Array): Image {
  const png = PNG.sync.read(Buffer.from(buf));
  return { width: png.width, height: png.height, data: png.data };
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// pixelmatch's YIQ colour distance between pixel i of a and pixel j of b.
function delta(a: Uint8Array, i: number, b: Uint8Array, j: number): number {
  const dr = a[i]! - b[j]!;
  const dg = a[i + 1]! - b[j + 1]!;
  const db = a[i + 2]! - b[j + 2]!;
  const y = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
  const iq = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
  const q = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
  return 0.5053 * y * y + 0.299 * iq * iq + 0.1957 * q * q;
}

const MAX_DELTA = 35215 * PIXELMATCH_THRESHOLD * PIXELMATCH_THRESHOLD;

/** Pixels that are not background (by the same colour threshold as the diff). */
export function drawingMask(img: Image, background: string): Uint8Array {
  const bgPx = new Uint8Array([...hexToRgb(background), 255]);
  const out = new Uint8Array(img.width * img.height);
  for (let p = 0; p < out.length; p++) {
    out[p] = delta(img.data, p * 4, bgPx, 0) > MAX_DELTA ? 1 : 0;
  }
  return out;
}

/** Per-pixel difference map from pixelmatch (1 = differs). */
export function diffMap(a: Image, b: Image): Uint8Array {
  const { width, height } = a;
  const out = new Uint8Array(width * height * 4);
  pixelmatch(a.data, b.data, out, width, height, {
    threshold: PIXELMATCH_THRESHOLD,
    includeAA: true,
    diffMask: true,
    diffColor: [255, 0, 0],
  });
  const map = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < map.length; p++, i += 4) {
    map[p] = out[i] === 255 && out[i + 1] === 0 && out[i + 2] === 0 && out[i + 3]! > 0 ? 1 : 0;
  }
  return map;
}

/** Does pixel p of `from` have a matching colour within r px in `to`? */
function hasMatchNearby(from: Image, to: Image, p: number, r: number): boolean {
  const { width, height } = from;
  const x = p % width;
  const y = (p - x) / width;
  const fi = p * 4;
  for (let yy = Math.max(0, y - r); yy <= Math.min(height - 1, y + r); yy++) {
    for (let xx = Math.max(0, x - r); xx <= Math.min(width - 1, x + r); xx++) {
      if (delta(from.data, fi, to.data, (yy * width + xx) * 4) <= MAX_DELTA) return true;
    }
  }
  return false;
}

export function matchFromShares(wrongShare: number, nearShare: number): number {
  const score =
    (1 - Math.pow(Math.max(0, wrongShare), WRONG_EXPONENT)) *
    (1 - NEAR_MISS_WEIGHT * Math.max(0, nearShare));
  // floor (with a hair of slack for float noise) so 79.99 never shows as 80.
  return Math.max(0, Math.min(100, Math.floor(score * 100 + 1e-9)));
}

export function scoreImages(candidate: Image, target: Image, background: string): ScoreResult {
  if (candidate.width !== target.width || candidate.height !== target.height) {
    throw new Error("Image sizes differ");
  }
  const { width, height } = target;
  const maskA = drawingMask(candidate, background);
  const maskB = drawingMask(target, background);
  const diff = diffMap(candidate, target);

  const cells = GRID_COLS * GRID_ROWS;
  const cellMask = new Array<number>(cells).fill(0);
  const cellCost = new Array<number>(cells).fill(0);
  let pixelsInMask = 0;
  let wrongInMask = 0;
  let nearInMask = 0;
  for (let y = 0; y < height; y++) {
    const row = Math.min(GRID_ROWS - 1, Math.floor((y * GRID_ROWS) / height));
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!maskA[p] && !maskB[p]) continue;
      const cell = row * GRID_COLS + Math.min(GRID_COLS - 1, Math.floor((x * GRID_COLS) / width));
      pixelsInMask++;
      cellMask[cell]!++;
      if (!diff[p]) continue;
      const near =
        hasMatchNearby(target, candidate, p, SHIFT_TOLERANCE_PX) &&
        hasMatchNearby(candidate, target, p, SHIFT_TOLERANCE_PX);
      if (near) {
        nearInMask++;
        cellCost[cell]! += NEAR_MISS_WEIGHT;
      } else {
        wrongInMask++;
        cellCost[cell]! += 1;
      }
    }
  }

  const match =
    pixelsInMask === 0
      ? 100
      : matchFromShares(wrongInMask / pixelsInMask, nearInMask / pixelsInMask);
  const grid = cellMask.map((m, i) => (m === 0 ? 0 : round2(Math.min(1, cellCost[i]! / m))));
  return { match, grid, pixelsInMask, wrongInMask, nearInMask };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function scorePngs(candidatePng: Buffer | Uint8Array, targetPng: Buffer | Uint8Array, background: string): ScoreResult {
  return scoreImages(decodePng(candidatePng), decodePng(targetPng), background);
}
