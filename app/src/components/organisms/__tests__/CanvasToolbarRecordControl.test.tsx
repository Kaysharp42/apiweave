import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CanvasToolbarRecordControl } from "../CanvasToolbarRecordControl";

const base = { stepCount: 0, stopping: false, disabled: false, onRecord: vi.fn(), onStop: vi.fn() };

describe("CanvasToolbarRecordControl", () => {
  it("opens the start dialog from Record", async () => {
    const onRecord = vi.fn();
    render(<CanvasToolbarRecordControl {...base} state="idle" onRecord={onRecord} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Record browser steps" }));
    expect(onRecord).toHaveBeenCalledOnce();
  });

  it.each([
    ["while a run is in progress", { state: "idle", disabled: true }],
    ["while the browser opens", { state: "starting", disabled: false }],
    ["while another workflow is being recorded", { state: "elsewhere", disabled: false }],
  ] as const)("cannot record %s", (_when, props) => {
    render(<CanvasToolbarRecordControl {...base} {...props} />);
    expect(screen.getByRole("button", { name: "Record browser steps" })).toBeDisabled();
  });

  it("shows the live step count and stops from Stop", async () => {
    const onStop = vi.fn();
    render(<CanvasToolbarRecordControl {...base} state="recording" stepCount={3} onStop={onStop} />);
    expect(screen.getByText("Recording — 3 steps")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Stop recording" }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it.each([
    ["replaying", "Replaying the steps…"],
    ["picking", "Click the element in the browser"],
  ] as const)("says what a re-pick or re-record is %s, and cancels it", async (state, text) => {
    const onStop = vi.fn();
    render(<CanvasToolbarRecordControl {...base} state={state} onStop={onStop} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it.each(["replaying", "picking"] as const)("says it is cancelling a %s, not recording nothing", (state) => {
    render(<CanvasToolbarRecordControl {...base} state={state} stopping stepCount={0} />);
    expect(screen.getAllByText("Cancelling…")).toHaveLength(2);
    expect(screen.queryByText("Recording — 0 steps")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("keeps the count while a recording stops, and disables Stop", () => {
    render(<CanvasToolbarRecordControl {...base} state="recording" stopping stepCount={1} />);
    expect(screen.getByText("Recording — 1 step")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop recording" })).toBeDisabled();
  });

  it("keeps the count, without the label, when the toolbar is narrow", () => {
    render(<CanvasToolbarRecordControl {...base} state="recording" stopping stepCount={1} showLabel={false} />);
    expect(screen.getByText("1 step")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop recording" })).toBeDisabled();
  });

  it.each([
    ["replaying", "Replaying…"],
    ["picking", "Picking…"],
  ] as const)("shortens what it says about a %s when the toolbar is narrow", (state, text) => {
    render(<CanvasToolbarRecordControl {...base} state={state} showLabel={false} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText("Cancel")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("says the browser is opening while it starts", () => {
    render(<CanvasToolbarRecordControl {...base} state="starting" />);
    expect(screen.getByText("Opening browser…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record browser steps" })).toBeDisabled();
  });

  describe("after Stop", () => {
    it("shows the recorded step count and omits the review suffix at 0", () => {
      render(
        <CanvasToolbarRecordControl
          {...base}
          state="idle"
          stepCount={12}
          needsReviewCount={0}
        />,
      );

      expect(screen.getByText("12 steps recorded")).toBeInTheDocument();
      expect(screen.queryByText(/needs review|need review/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Record browser steps" })).toBeInTheDocument();
    });

    it("shows '12 steps recorded · 1 needs review' and frames the gap when clicked", async () => {
      const onReviewNeedsReview = vi.fn();
      render(
        <CanvasToolbarRecordControl
          {...base}
          state="idle"
          stepCount={12}
          needsReviewCount={1}
          onReviewNeedsReview={onReviewNeedsReview}
        />,
      );

      const summary = screen.getByRole("button", {
        name: "12 steps recorded · 1 needs review",
      });
      await userEvent.setup().click(summary);
      expect(onReviewNeedsReview).toHaveBeenCalledOnce();
    });

    it("uses the plural for several gaps needing review", () => {
      render(
        <CanvasToolbarRecordControl
          {...base}
          state="idle"
          stepCount={12}
          needsReviewCount={3}
          onReviewNeedsReview={vi.fn()}
        />,
      );

      expect(screen.getByText("12 steps recorded · 3 need review")).toBeInTheDocument();
    });

    it("records one step in the singular", () => {
      render(
        <CanvasToolbarRecordControl
          {...base}
          state="idle"
          stepCount={1}
          needsReviewCount={0}
        />,
      );

      expect(screen.getByText("1 step recorded")).toBeInTheDocument();
    });
  });
});
