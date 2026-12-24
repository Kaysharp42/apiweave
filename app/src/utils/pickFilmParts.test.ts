import { expect, it } from "vitest";
import type { RunFilm } from "@shared/types/RunFilm";
import { pickFilmParts } from "./pickFilmParts";

it("keeps the picked workflows with their own steps, and the project run's result", () => {
  const film = {
    status: "failed",
    parts: [{ name: "Login" }, { name: "Pay" }, { name: "Refund" }],
    steps: [
      { id: "a", part: 0 },
      { id: "b", part: 1 },
      { id: "c", part: 2 },
    ],
  } as unknown as RunFilm;

  const picked = pickFilmParts(film, new Set([2, 0]));

  expect(picked.parts.map((part) => part.name)).toEqual(["Login", "Refund"]);
  expect(picked.steps.map((step) => [step.id, picked.parts[step.part]!.name])).toEqual([
    ["a", "Login"],
    ["c", "Refund"],
  ]);
  expect(picked.status).toBe("failed");
});
