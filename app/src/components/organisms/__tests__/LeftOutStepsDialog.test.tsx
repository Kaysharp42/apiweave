import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LeftOutStepsDialog,
  leftOutStepsMessage,
} from "../LeftOutStepsDialog";
import useLeftOutStepsStore from "../../../stores/LeftOutStepsStore";

const step = (id: string, label: string) => ({ id, label });

beforeEach(() => {
  useLeftOutStepsStore.getState().close();
});

describe("LeftOutStepsDialog", () => {
  it.each([
    [["GET request"], true, "“GET request” is not connected to Start. Connect it, then press Run again."],
    [["GET request"], false, "“GET request” is not connected to Start. Run anyway skips it."],
    [["A", "B", "C"], false, "3 steps are not connected to Start: A, B and C. Run anyway skips all 3."],
    [
      ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
      false,
      "9 steps are not connected to Start: A, B, C, D, E and 4 more. Run anyway skips all 9.",
    ],
  ])("says of %j (one clear place: %s) what to do", (labels, canConnect, text) => {
    expect(leftOutStepsMessage(labels.map((label) => step(label, label)), canConnect)).toBe(text);
  });

  it("offers Connect it when there is one clear place", async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn();
    useLeftOutStepsStore.getState().show({
      steps: [step("req", "GET request")],
      onConnect,
      onShow: vi.fn(),
      onRunAnyway: vi.fn(),
    });

    render(<LeftOutStepsDialog />);

    expect(
      screen.getByRole("heading", { name: "Nothing will be sent" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "“GET request” is not connected to Start. Connect it, then press Run again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Run anyway" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Connect it" }));
    expect(onConnect).toHaveBeenCalledOnce();
    expect(useLeftOutStepsStore.getState().shown).toBeNull();
  });

  it("shows the first of several when there is no single clear place", async () => {
    const user = userEvent.setup();
    const onShow = vi.fn();
    useLeftOutStepsStore.getState().show({
      steps: [step("a", "A"), step("b", "B")],
      onConnect: null,
      onShow,
      onRunAnyway: vi.fn(),
    });

    render(<LeftOutStepsDialog />);

    expect(
      screen.queryByRole("button", { name: "Connect it" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show first step" }));
    expect(onShow).toHaveBeenCalledOnce();
  });

  it("runs anyway from the secondary button", async () => {
    const user = userEvent.setup();
    const onRunAnyway = vi.fn();
    useLeftOutStepsStore.getState().show({
      steps: [step("a", "A")],
      onConnect: vi.fn(),
      onShow: vi.fn(),
      onRunAnyway,
    });

    render(<LeftOutStepsDialog />);
    await user.click(screen.getByRole("button", { name: "Run anyway" }));

    expect(onRunAnyway).toHaveBeenCalledOnce();
    expect(useLeftOutStepsStore.getState().shown).toBeNull();
  });
});
