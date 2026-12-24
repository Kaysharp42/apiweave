import { expect, it } from "vitest";
import type { FilmPicture } from "../types/FilmPicture";
import { drawFilm } from "./drawFilm";

it("names the workflows left out of a project's video on its last card, failures first", () => {
  const written: string[] = [];
  const known: Record<string, unknown> = {
    measureText: () => ({ width: 0 }),
    fillText: (line: string) => written.push(line),
  };
  const ctx = new Proxy(known, { get: (target, name) => target[name as string] ?? (() => undefined) });
  const picture = {
    film: {
      title: "Release 2.4",
      project: "Shop",
      status: "failed",
      parts: [{ name: "Browse", outcome: "passed", note: null }],
      steps: [],
    },
    leftOut: [
      { name: "Sign in", outcome: "passed" },
      { name: "Pay", outcome: "failed" },
    ],
    timeline: { scenes: [{ kind: "closing", startMs: 0, lengthMs: 9_000, steps: [] }], totalMs: 9_000 },
    style: {},
    pages: new Map(),
    still: true,
  } as unknown as FilmPicture;

  drawFilm(ctx as unknown as CanvasRenderingContext2D, picture, 5_000);

  expect(written).toContain("Failed");
  expect(written).toContain("Not in this video: 1 failed (Pay), 1 passed (Sign in)");
});
