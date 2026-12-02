import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReactFlowProvider } from "@xyflow/react";
import NoteNode from "./NoteNode";

vi.mock("../../hooks/useNodeConfigPatch", () => ({
  useNodeConfigPatch: () => () => {},
}));

describe("NoteNode", () => {
  it("renders as an annotation instead of an executable node", () => {
    render(
      <ReactFlowProvider>
        <NoteNode
          id="note-1"
          type="note"
          selected={false}
          dragging={false}
          draggable
          selectable
          deletable
          zIndex={0}
          isConnectable={false}
          positionAbsoluteX={0}
          positionAbsoluteY={0}
          data={{
            label: "Retry plan",
            config: { content: "Pause before the fallback request." },
          }}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByLabelText("Canvas note: Retry plan")).toBeTruthy();
    // The title is edited on the note itself — it has no details dialog.
    expect(screen.getByLabelText("Note title")).toHaveValue("Retry plan");
    expect(screen.queryByText("Annotation")).toBeNull();
    expect(screen.getByDisplayValue("Pause before the fallback request.")).toBeTruthy();
    expect(screen.queryByLabelText(/Node status:/)).toBeNull();
  });

  it("sets the title and the body on the same line, and grows instead of showing a resize grip", () => {
    render(
      <ReactFlowProvider>
        <NoteNode
          id="note-1"
          type="note"
          selected
          dragging={false}
          draggable
          selectable
          deletable
          zIndex={0}
          isConnectable={false}
          positionAbsoluteX={0}
          positionAbsoluteY={0}
          data={{
            label: "Retry plan",
            config: { content: "Pause before the fallback request." },
          }}
        />
      </ReactFlowProvider>,
    );

    const title = screen.getByLabelText("Note title");
    const body = screen.getByLabelText("Content for Retry plan");

    // The header's padding, glyph and gap put the title's field at 32px; the
    // body's wrapper uses the same `pl-8`, so the two text edges line up.
    expect(title.closest("header")).toHaveClass("gap-1.5");
    expect(body.parentElement?.parentElement).toHaveClass("pl-8");

    // Auto-resize removes the native grip and lets the note grow with its
    // content (N6).
    expect(body).toHaveClass("resize-none");
    expect(body).not.toHaveClass("resize-y");
  });
});
