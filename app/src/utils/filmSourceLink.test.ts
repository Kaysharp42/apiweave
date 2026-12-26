import { describe, expect, it } from "vitest";
import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmTimeline } from "../types/FilmTimeline";
import { sourceLink } from "./filmSourceLink";

const step = (id: string, check?: { outcome: "passed" | "failed"; sourceStepId?: string }) =>
  ({ id, name: `Step ${id}`, checks: check === undefined ? [] : [{ text: "t", ...check }] }) as unknown as RunFilmStep;
const film = { steps: [step("a"), step("b")] } as RunFilm;
const chapter = { totalMs: 1, scenes: [{ kind: "chapter", startMs: 0, lengthMs: 1, steps: [0, 1] }] } satisfies FilmTimeline;
const single = { totalMs: 1, scenes: [{ kind: "step", startMs: 0, lengthMs: 1, steps: [0] }] } satisfies FilmTimeline;
const read = step("c", { outcome: "failed", sourceStepId: "b" });

describe("sourceLink", () => {
  it.each([
    ["no step", undefined, single, false, null],
    ["a check that passed", step("c", { outcome: "passed", sourceStepId: "b" }), single, false, null],
    ["a check with no source", step("c", { outcome: "failed" }), single, false, null],
    ["a source that is not in the film", step("c", { outcome: "failed", sourceStepId: "z" }), single, false, null],
    ["a check of the step's own answer", step("b", { outcome: "failed", sourceStepId: "b" }), single, false, null],
    ["a source with a scene of its own", read, single, false, { step: 1, name: "Step b", everyStep: false }],
    ["a source inside a chapter", read, chapter, false, { step: 1, name: "Step b", everyStep: true }],
    ["every step already played", read, single, true, { step: 1, name: "Step b", everyStep: true }],
  ])("for %s", (_case, from, timeline, everyStep, expected) => {
    expect(sourceLink(film, from, timeline, everyStep)).toEqual(expected);
  });
});
