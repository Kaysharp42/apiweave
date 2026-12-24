import { describe, expect, it } from "vitest";
import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import { sceneTimeOf } from "./filmFootage";
import { buildFilmTimeline, sceneIndexAt } from "./filmTimeline";

function film(steps: readonly Partial<RunFilmStep>[]): RunFilm {
  return {
    steps: steps.map((step) => ({ outcome: "passed", chapter: "Orders", checks: [], footageId: null, ...step })),
  } as unknown as RunFilm;
}

describe("buildFilmTimeline", () => {
  it("shortens a long run's passed steps but always plays a failed one by itself", () => {
    const steps = Array.from({ length: 50 }, (_, index) => ({ outcome: index === 20 ? ("failed" as const) : ("passed" as const) }));
    const long = film([...steps, { outcome: "not-run" }]);

    const grouped = buildFilmTimeline(long, false);
    expect(grouped.scenes.map((scene) => [scene.kind, scene.steps.length])).toEqual([
      ["opening", 0],
      ["chapter", 20],
      ["step", 1],
      ["chapter", 29],
      ["closing", 0],
    ]);
    // Scenes follow each other without a gap, up to the end.
    expect(grouped.scenes.at(-1)!.startMs + grouped.scenes.at(-1)!.lengthMs).toBe(grouped.totalMs);
    expect(sceneIndexAt(grouped, grouped.scenes[2]!.startMs)).toBe(2);
    expect(sceneIndexAt(grouped, grouped.totalMs)).toBe(4);

    expect(buildFilmTimeline(long, true).scenes).toHaveLength(52);
    expect(buildFilmTimeline(film(steps.slice(0, 10)), false).scenes).toHaveLength(12);
  });

  it("gives a step's moving pictures room to play, sped up when it took long, and stops them before the scene ends", () => {
    const slow = { footageId: "f", durationMs: 30_000 };
    const scene = buildFilmTimeline(film([slow]), false).scenes[1]!;
    const page = { durationMs: 31_000, frames: [], points: [] };
    const end = sceneTimeOf(page, film([slow]).steps[0]!, scene.lengthMs)(page.durationMs);

    expect(scene.lengthMs).toBeLessThan(8_000);
    expect(end).toBeGreaterThan(4_000);
    expect(end).toBeLessThan(scene.lengthMs - 1_000);
  });
});
