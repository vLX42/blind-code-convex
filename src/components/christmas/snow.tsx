"use client";

import { useMemo } from "react";

// Light falling snow: a few dozen CSS-animated flakes, no canvas, no JS loop.
export function Snow({ count = 36 }: { count?: number }) {
  const flakes = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const r1 = ((i * 9301 + 49297) % 233280) / 233280;
        const r2 = ((i * 4099 + 7919) % 233280) / 233280;
        const r3 = ((i * 6151 + 1543) % 233280) / 233280;
        return {
          left: r1 * 100,
          size: 2 + Math.round(r2 * 3),
          duration: 9 + r3 * 10,
          delay: -r2 * 18,
          drift: (r3 - 0.5) * 60,
          opacity: 0.35 + r1 * 0.45,
        };
      }),
    [count],
  );
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      {flakes.map((f, i) => (
        <span
          key={i}
          className="xmas-flake"
          style={
            {
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              opacity: f.opacity,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              "--drift": `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
