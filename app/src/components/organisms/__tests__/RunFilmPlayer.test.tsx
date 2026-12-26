import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import { RunFilmPlayer } from "../RunFilmPlayer";

const step = (id: string, name: string, change: Partial<RunFilmStep> = {}): RunFilmStep => ({
  id,
  part: 0,
  nodeId: id,
  name,
  type: "http-request",
  outcome: "passed",
  durationMs: 1,
  caption: `${name} caption`,
  request: null,
  statusCode: null,
  statusText: null,
  attempts: 1,
  page: null,
  checks: [],
  saved: [],
  note: null,
  screenshotId: null,
  footageId: null,
  ...change,
});

const failedCheck = (sourceStepId: string) => ({ text: "total equals 42", outcome: "failed" as const, ruleIndex: 0, sourceStepId });

function film(project: string | null, source = "run:create"): RunFilm {
  return {
    id: "run",
    title: "Checkout",
    project,
    parts: [{ workflowId: "wf", name: "Flow", runId: "run", outcome: "failed", note: null }],
    environmentName: null,
    status: "failed",
    startedAt: null,
    durationMs: 1,
    steps: [step("run:create", "Create order"), step("run:wait", "Wait"), step("run:check", "Check order", { outcome: "failed", checks: [failedCheck(source)] })],
    note: null,
    versionKept: true,
  };
}

/** Opens the player, stops it and moves `scenes` forward from the opening card. */
function watch(shown: RunFilm, scenes: number): void {
  render(<RunFilmPlayer film={shown} workspaceId="ws" onShowStep={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  for (let index = 0; index < scenes; index++) fireEvent.click(screen.getByRole("button", { name: "Next step" }));
}

const link = (): HTMLElement | null => screen.queryByRole("button", { name: /^Go to the step it read/ });
const picture = (): string | null => screen.getByRole("img").getAttribute("aria-label");

describe("RunFilmPlayer, a failed check", () => {
  beforeEach(() => {
    // jsdom has neither.
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  it("links to the step it read, by name, and keeps the focus on the player", () => {
    watch(film(null), 3);
    expect(picture()).toBe("Check order caption");

    expect(link()).toHaveTextContent("Go to the step it read: Create order");
    // Following the link from a playing film stops it there.
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    // Where a keyboard user's focus is.
    link()!.focus();
    fireEvent.click(link()!);

    expect(picture()).toBe("Create order caption");
    expect(screen.getByRole("button", { name: "Play" })).toHaveFocus();
    expect(link()).not.toBeInTheDocument();
  });

  it("opens up a project's chapter to show the step inside it", () => {
    watch(film("Shop"), 2);
    fireEvent.click(link()!);

    expect(picture()).toBe("Flow: Create order caption");
    expect(screen.getByRole("switch", { name: "Every step" })).toBeChecked();
  });

  it("has no link when what it read is the step itself or not in the film", () => {
    watch(film(null, "run:check"), 3);
    expect(link()).not.toBeInTheDocument();
  });
});
