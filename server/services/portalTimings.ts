import type { Response } from "express";

// Relative durations only. No identifiers, URLs or authentication material.
export function portalTimer(res: Response) {
  let previous = performance.now();
  return (stage: string) => {
    const now = performance.now();
    res.append("Server-Timing", `${stage};dur=${(now - previous).toFixed(1)}`);
    previous = now;
  };
}
