import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const canvasSource = readFileSync(
  join(process.cwd(), "src/components/WorkflowCanvas.tsx"),
  "utf8",
);

describe("WorkflowCanvas", () => {
  it("changes environment without announcing it in a toast", () => {
    expect(canvasSource).not.toMatch(/toast\.success\(`Environment:/);
    expect(canvasSource).toMatch(/setSelectedEnv\(wfId, processed\)/);
  });

  it("only mounts the minimap when the canvas preference is on", () => {
    expect(canvasSource).toMatch(/canvasPrefs\.minimapVisible && \(\s*<RunMiniMap/);
  });

  it("keeps the canvas tip off the canvas during a run", () => {
    expect(canvasSource).toMatch(
      /canvasPrefs\.tipsEnabled && canvasTip && !isRunning/,
    );
  });

  it("drops a second drag onto a branch that is already drawn", () => {
    // The assertion branch builds its edge by hand, so ReactFlow's own dedupe
    // never runs on it; a duplicate would make every save fail validation.
    expect(canvasSource).toMatch(/if \(hasDuplicateConnection\(eds, params\)\) return eds;/);
  });

  it("clears a save's dirty mark only through the saved-content check", () => {
    // A save takes a round trip; an edit made during it is not on the server.
    // The bare clear after the write claimed "Saved" over that edit.
    expect(canvasSource).toMatch(
      /markTabCleanIfSaved\(workflowId \?\? "", savedWorkflow/,
    );
    expect(canvasSource).not.toMatch(/markClean\(workflowId \?\? ""\)/);
  });
});
