import { describe, expect, it } from "vitest";
import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import { sceneTimeOf } from "./filmFootage";
import { buildFilmTimeline, sceneIndexAt } from "./filmTimeline";

function film(steps: readonly Partial<RunFilmStep>[]): RunFilm {
  return {
    project: null,
    parts: [{}, {}],
    steps: steps.map((step) => ({ outcome: "passed", part: 0, checks: [], footageId: null, ...step })),
  } as unknown as RunFilm;
}

describe("buildFilmTimeline", () => {
  it("plays every step of a run by itself, however long the run is", () => {
    const steps = Array.from({ length: 110 }, () => ({}));
    const timeline = buildFilmTimeline(film([...steps, { outcome: "not-run" }]), false);

    expect(timeline.scenes.map((scene) => scene.steps)).toEqual([[], ...steps.map((_, index) => [index]), []]);
    // Scenes follow each other without a gap, up to the end.
    expect(timeline.scenes.at(-1)!.startMs + timeline.scenes.at(-1)!.lengthMs).toBe(timeline.totalMs);
    expect(sceneIndexAt(timeline, timeline.scenes[2]!.startMs)).toBe(2);
    expect(sceneIndexAt(timeline, timeline.totalMs)).toBe(111);
  });

  it("tells a project's passed workflow in one scene, and a failed one's last steps by themselves", () => {
    const steps = [
      { part: 0 },
      { part: 0 },
      { part: 1 },
      { part: 1 },
      { part: 1, outcome: "failed" as const },
      { part: 1, outcome: "not-run" as const },
    ];
    const project = { ...film(steps), project: "Shop" };

    expect(buildFilmTimeline(project, false).scenes.map((scene) => scene.steps)).toEqual([[], [0, 1], [2, 3], [4], []]);
    expect(buildFilmTimeline(project, true).scenes.map((scene) => scene.steps)).toEqual([[], [0], [1], [2], [3], [4], []]);
  });

  it("plays the moving pictures of a project's browser steps one by one, but not of a long workflow", () => {
    const moving = { footageId: "f", durationMs: 200 };
    const project = (steps: readonly Partial<RunFilmStep>[]) => ({ ...film(steps), project: "Shop" });
    const scenesOf = (steps: readonly Partial<RunFilmStep>[]) => buildFilmTimeline(project(steps), false).scenes.map((scene) => scene.steps);

    expect(scenesOf([{}, {}, moving, moving, {}])).toEqual([[], [0, 1], [2], [3], [4], []]);
    expect(scenesOf(Array.from({ length: 41 }, () => moving))).toHaveLength(3);
  });

  it("spends less time on a quick browser step, but not on one that checks, fails or takes long", () => {
    const quick = { type: "browser", footageId: "f", durationMs: 100 };
    const check = { text: "Expect Welcome visible", outcome: "passed" as const };
    const steps = [quick, { ...quick, checks: [check] }, { ...quick, outcome: "failed" as const }, { ...quick, durationMs: 1_500 }];
    const [first, ...others] = buildFilmTimeline(film(steps), false).scenes.slice(1, -1).map((scene) => scene.lengthMs);

    expect(first).toBeLessThan(1_300);
    expect(Math.min(...others)).toBeGreaterThan(1_800);
  });

  it("gives a step's moving pictures room to play, sped up when it took long, and stops them before the scene ends", () => {
    const slow = { footageId: "f", durationMs: 30_000 };
    const scene = buildFilmTimeline(film([slow]), false).scenes[1]!;
    const page = { durationMs: 31_000, frames: [], start: null, points: [] };
    const end = sceneTimeOf(page, film([slow]).steps[0]!, scene.lengthMs)(page.durationMs);

    expect(scene.lengthMs).toBeLessThan(8_000);
    expect(end).toBeGreaterThan(4_000);
    expect(end).toBeLessThan(scene.lengthMs - 1_000);
  });
});
