import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResponseTimeCheckResult } from "@shared/types/ResponseTimeCheckResult";
import type { RunOperation } from "@shared/types/RunOperation";
import { ResponseTimeCheckDialog } from "./ResponseTimeCheckDialog";

const { addResponseTimeCheck } = vi.hoisted(() => ({
  addResponseTimeCheck: vi.fn(),
}));

vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: { assertions: { addResponseTimeCheck } },
}));

const workflow = (workflowId: string, name: string) => ({
  workflowId,
  name,
  nodeIds: [`${workflowId}-node`],
});

const operation: RunOperation = {
  method: "POST",
  path: "/orders",
  label: "POST /orders",
  workflows: [
    workflow("wf-1", "Create order"),
    workflow("wf-2", "Retry order"),
  ],
  environmentId: "env-1",
  pace: {
    usualMs: 420,
    recentMs: 910,
    slower: true,
    slowerSince: "2026-12-16T06:00:00.000Z",
  },
  latency: [],
  calls: 12,
  failures: 1,
};

const result = (
  over: Partial<ResponseTimeCheckResult> = {},
): ResponseTimeCheckResult => ({
  workflowId: "wf-1",
  added: 1,
  already: 0,
  blocked: [],
  ...over,
});

function renderDialog(
  over: Partial<RunOperation> = {},
  environmentName: string | null = "staging",
) {
  const onClose = vi.fn();
  const props = {
    operation: { ...operation, ...over },
    workspaceId: "ws-1",
    environmentName,
    onClose,
  };
  const view = render(<ResponseTimeCheckDialog {...props} />);
  return { ...view, onClose, props };
}

beforeEach(() => {
  addResponseTimeCheck.mockReset();
});

describe("ResponseTimeCheckDialog", () => {
  it("sends one call per ticked workflow, in order and one after another", async () => {
    let releaseFirst: () => void = () => undefined;
    addResponseTimeCheck.mockImplementation((input: { workflowId: string }) => {
      if (input.workflowId === "wf-1") {
        return new Promise<ResponseTimeCheckResult>((resolve) => {
          releaseFirst = () => resolve(result({ workflowId: "wf-1" }));
        });
      }
      return Promise.resolve(result({ workflowId: "wf-2" }));
    });
    renderDialog();

    expect(
      screen.getByLabelText("Fail the run when POST /orders takes longer than (ms)"),
    ).toHaveValue(550);
    expect(
      screen.getByText("Usually 420ms, recently 910ms on staging. The check counts in every environment."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add check" }));

    await waitFor(() => expect(addResponseTimeCheck).toHaveBeenCalledTimes(1));
    expect(addResponseTimeCheck).toHaveBeenNthCalledWith(1, {
      workspaceId: "ws-1",
      workflowId: "wf-1",
      method: "POST",
      path: "/orders",
      maxMs: 550,
    });
    expect(screen.getByRole("button", { name: "Adding…" })).toBeInTheDocument();
    expect(addResponseTimeCheck).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseFirst();
    });
    await waitFor(() => expect(addResponseTimeCheck).toHaveBeenCalledTimes(2));
    expect(addResponseTimeCheck).toHaveBeenNthCalledWith(2, {
      workspaceId: "ws-1",
      workflowId: "wf-2",
      method: "POST",
      path: "/orders",
      maxMs: 550,
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Create order: check added.",
    );
    expect(screen.getByText("Retry order: check added.")).toBeInTheDocument();
  });

  it("leaves out the environment when it has no name", () => {
    renderDialog({}, null);
    expect(
      screen.getByText("Usually 420ms, recently 910ms. The check counts in every environment."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/ on staging/)).not.toBeInTheDocument();
  });

  it("sends nothing for a wrong number or no ticked workflow, and says why", () => {
    renderDialog();
    const number = screen.getByLabelText("Fail the run when POST /orders takes longer than (ms)");
    fireEvent.change(number, {
      target: { value: "550.5" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Create order" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Retry order" }));
    fireEvent.click(screen.getByRole("button", { name: "Add check" }));

    expect(
      screen.getByText("Enter a whole number from 1 to 600000."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose at least one workflow.",
    );
    expect(number).toHaveFocus();
    expect(addResponseTimeCheck).not.toHaveBeenCalled();

    fireEvent.change(number, {
      target: { value: "600000" },
    });
    expect(
      screen.queryByText("Enter a whole number from 1 to 600000."),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add check" }));
    expect(screen.getByRole("checkbox", { name: "Create order" })).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose at least one workflow.",
    );
    expect(addResponseTimeCheck).not.toHaveBeenCalled();
  });

  it("names the workflow group by a legend", () => {
    renderDialog();
    const group = screen.getByRole("group", {
      name: "The check is added after this request in:",
    });
    expect(group).toContainElement(screen.getByRole("checkbox", { name: "Create order" }));
  });

  it("is a real form with the footer submit button bound to it", async () => {
    addResponseTimeCheck.mockResolvedValue(result());
    renderDialog();
    const number = screen.getByLabelText("Fail the run when POST /orders takes longer than (ms)");
    const form = number.closest("form");
    expect(form).not.toBeNull();
    const button = screen.getByRole("button", { name: "Add check" });
    expect(button).toHaveAttribute("type", "submit");
    expect(button).toHaveAttribute("form", form!.id);
    fireEvent.submit(form!);
    await waitFor(() => expect(addResponseTimeCheck).toHaveBeenCalledTimes(1));
  });

  it("wraps the call in the label anywhere", () => {
    const path = "/v1/tenants/{id}/contracts/{id}/amendments/{id}/countersignatures/current";
    renderDialog({ path });
    expect(screen.getByText(`POST ${path}`)).toHaveClass("wrap-anywhere");
  });

  it("shows each answer as its own line, warnings first and focused", async () => {
    const names = [
      ["one", "One", result({ workflowId: "one", added: 1 })],
      ["two", "Two", result({ workflowId: "two", added: 2 })],
      [
        "already",
        "Already",
        result({ workflowId: "already", already: 1, added: 0 }),
      ],
      [
        "prev",
        "Prev",
        result({
          workflowId: "prev",
          added: 0,
          blocked: [{ nodeId: "n", label: "Save", reason: "previous" }],
        }),
      ],
      [
        "unlabelled",
        "Unlabelled",
        result({
          workflowId: "unlabelled",
          added: 0,
          blocked: [{ nodeId: "n", label: null, reason: "previous" }],
        }),
      ],
      [
        "merge",
        "Merge",
        result({
          workflowId: "merge",
          added: 0,
          blocked: [{ nodeId: "n", label: "Join", reason: "merge" }],
        }),
      ],
    ] as const;
    addResponseTimeCheck.mockImplementation(
      async (input: { workflowId: string }) => {
        const found = names.find(([id]) => id === input.workflowId);
        if (found === undefined)
          throw new Error(`unknown workflow ${input.workflowId}`);
        return found[2];
      },
    );
    const { onClose } = renderDialog({
      workflows: names.map(([id, name]) => workflow(id, name)),
    });
    fireEvent.click(screen.getByRole("button", { name: "Add check" }));

    const status = await screen.findByRole("status");
    const lines = Array.from(status.children).map((line) => line.textContent);
    expect(lines).toEqual([
      "Prev: not added after Save. The next step reads the previous result, and the check would take its place. Add it on the canvas.",
      "Unlabelled: not added after the request. The next step reads the previous result, and the check would take its place. Add it on the canvas.",
      "Merge: not added after Join. The next step joins branches and reads their results. Add it on the canvas.",
      "One: check added.",
      "Two: 2 checks added.",
      "Already: already has a response-time check. Its limit was not changed.",
    ]);
    expect(status).toHaveTextContent(
      "Already: already has a response-time check. Its limit was not changed.",
    );
    expect(screen.getByText(/^Prev: not added/).parentElement?.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("One: check added.").parentElement?.querySelector("svg")).toBeNull();
    await waitFor(() =>
      expect(screen.getByText(/^Prev: not added/).parentElement).toHaveFocus(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps going after an error and says each error line", async () => {
    addResponseTimeCheck.mockImplementation(
      async (input: { workflowId: string }) => {
        if (input.workflowId === "wf-1") throw new Error("workflow is locked");
        return result({ workflowId: input.workflowId });
      },
    );
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Add check" }));

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(
      "Create order: not added. workflow is locked",
    );
    expect(status).toHaveTextContent("Retry order: check added.");
    expect(addResponseTimeCheck).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(
        screen.getByText("Create order: not added. workflow is locked").parentElement,
      ).toHaveFocus(),
    );
  });

  it("says a conflict in plain words, but only for the conflict code", async () => {
    addResponseTimeCheck.mockImplementation(
      async (input: { workflowId: string }) => {
        if (input.workflowId === "wf-1") {
          throw Object.assign(new Error("workflow revision is stale"), { code: "conflict" });
        }
        throw Object.assign(new Error("workflow revision is stale"), { code: "validation" });
      },
    );
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Add check" }));

    const status = await screen.findByRole("status");
    expect(
      screen.getByText("Create order: not added. The workflow was changed at the same moment. Try again."),
    ).toBeInTheDocument();
    expect(status).toHaveTextContent("Retry order: not added. workflow revision is stale");
  });

  it("sends once on a double click", async () => {
    let release: () => void = () => undefined;
    addResponseTimeCheck.mockImplementation(
      () =>
        new Promise<ResponseTimeCheckResult>((resolve) => {
          release = () => resolve(result());
        }),
    );
    renderDialog();
    const button = screen.getByRole("button", { name: "Add check" });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(addResponseTimeCheck).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Adding…" })).toBeInTheDocument();
    await act(async () => {
      release();
    });
  });

  it("keeps the names it opened with when the operation changes while it is open", async () => {
    addResponseTimeCheck.mockResolvedValue(result({ workflowId: "wf-1" }));
    const { rerender, props } = renderDialog();
    rerender(
      <ResponseTimeCheckDialog
        {...props}
        operation={{
          ...props.operation,
          workflows: [workflow("other", "Another workflow")],
        }}
      />,
    );

    expect(
      screen.getByRole("checkbox", { name: "Create order" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "Another workflow" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add check" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add check" }));
    await waitFor(() => expect(addResponseTimeCheck).toHaveBeenCalledTimes(1));
    expect(addResponseTimeCheck).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      workflowId: "wf-1",
      method: "POST",
      path: "/orders",
      maxMs: 550,
    });
  });
});
