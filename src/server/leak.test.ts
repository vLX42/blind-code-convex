import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { parseLevelConfig, playerHalf, otherHalf } from "./levels-config";

// 5. Leak check: no line of the private level code (the hidden halves and the
// reference answers) is in the built client bundle or in the git diff.
// Needs CHRISTMAS_LEVELS_JSON (private), so it skips in CI.

const raw = process.env.CHRISTMAS_LEVELS_JSON;
const ROOT = path.resolve(__dirname, "../..");

function distinctiveLines(): string[] {
  const lines = new Set<string>();
  for (const l of parseLevelConfig(raw)) {
    const halves = [playerHalf(l), l.hidden ? otherHalf(l) : ""];
    for (const half of halves) {
      for (const line of half.split("\n")) {
        const t = line.trim();
        if (t.length >= 24) lines.add(t);
      }
    }
  }
  return [...lines];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe.skipIf(!raw)("leak check", () => {
  const lines = raw ? distinctiveLines() : [];

  test("there are distinctive lines to look for", () => {
    // e.g. "loop-left { left: -76px" style lines from every hidden half.
    expect(lines.length).toBeGreaterThan(10);
  });

  test.skipIf(!existsSync(path.join(ROOT, ".next/static")))(
    "the built client bundle (.next/static) contains none of them",
    () => {
      const files = walk(path.join(ROOT, ".next/static")).filter((f) => /\.(js|css|html|json|txt)$/.test(f));
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        const text = readFileSync(f, "utf8");
        for (const line of lines) {
          expect(text.includes(line), `${path.relative(ROOT, f)} contains "${line}"`).toBe(false);
        }
      }
    },
  );

  test("the branch diff and new files contain none of them", () => {
    const sh = (cmd: string) => execSync(cmd, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const base = sh("git merge-base HEAD origin/main").trim();
    // Committed on this branch + uncommitted changes + untracked, not ignored files.
    const diff = sh(`git diff ${base} -- . ':(exclude)pnpm-lock.yaml'`);
    const untracked = sh("git ls-files --others --exclude-standard")
      .split("\n")
      .filter(Boolean)
      .filter((f) => !/^(video|\.agents|\.claude|\.codex|\.cursor|\.gemini|\.github\/skills|\.opencode|\.playwright-mcp)\//.test(f))
      .map((f) => readFileSync(path.join(ROOT, f), "utf8"))
      .join("\n");
    for (const line of lines) {
      expect(diff.includes(line), `git diff contains "${line}"`).toBe(false);
      expect(untracked.includes(line), `an untracked file contains "${line}"`).toBe(false);
    }
  });
});
