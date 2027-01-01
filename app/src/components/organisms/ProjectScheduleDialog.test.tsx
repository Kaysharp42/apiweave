import "../../__tests__/setup";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEDULE_SAVE_CONFLICT_MESSAGE } from "@shared/constants/schedule";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import type { ScopedEnvironment } from "../../types";
import { ProjectScheduleDialog } from "./ProjectScheduleDialog";

const environment = (environmentId: string, name: string): ScopedEnvironment => ({
  environmentId,
  name,
  variables: {},
  scopeType: "workspace",
  scopeId: "ws-1",
  isDefault: environmentId === "env-1",
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-01T10:00:00.000Z",
});

const ENVIRONMENTS = [
  environment("env-1", "Staging"),
  environment("env-2", "Production"),
  environment("env-3", "QA"),
];

const schedule = (over: Partial<ProjectSchedule> = {}): ProjectSchedule => ({
  projectId: "p-1",
  timing: { every: "weekday", hour: 8, minute: 0 },
  environmentId: "env-1",
  enabled: true,
  allowed: [],
  changed: false,
  nextAt: new Date(2027, 0, 4, 8, 0).toISOString(),
  missed: null,
  ...over,
});

const secretUse = (over: Partial<ScheduleSecretUse> = {}): ScheduleSecretUse => ({
  workflowId: "wf-1",
  workflowName: "Checkout",
  secretNames: ["API_TOKEN"],
  destinations: ["https://api.example.com"],
  runsScripts: false,
  ...over,
});

let preview: ReturnType<typeof vi.fn>;

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

interface Options {
  readonly schedule?: ProjectSchedule | null;
  readonly enabled?: boolean;
  readonly trayOff?: boolean;
  readonly defaultEnvironmentId?: string | null;
  readonly environments?: readonly ScopedEnvironment[];
  readonly environmentsLoaded?: boolean;
  readonly onSave?: ReturnType<typeof vi.fn>;
}

function renderDialog(options: Options = {}) {
  const onSave = options.onSave ?? vi.fn().mockResolvedValue(schedule());
  const save = onSave as unknown as ComponentProps<typeof ProjectScheduleDialog>["onSave"];
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const element = (
    <ProjectScheduleDialog
      workspaceId="ws-1"
      projectId="p-1"
      projectName="Checkout API"
      environments={options.environments ?? ENVIRONMENTS}
      environmentsLoaded={options.environmentsLoaded ?? true}
      defaultEnvironmentId={
        options.defaultEnvironmentId === undefined ? "env-1" : options.defaultEnvironmentId
      }
      schedule={options.schedule === undefined ? schedule() : options.schedule}
      enabled={options.enabled ?? true}
      trayOff={options.trayOff ?? false}
      onSave={save}
      onSaved={onSaved}
      onClose={onClose}
    />
  );
  const view = render(element);
  return { onSave, onSaved, onClose, view, element };
}

beforeEach(() => {
  preview = vi.fn().mockResolvedValue([]);
  vi.stubGlobal("__APIWEAVE_SCHEDULE__", { preview });
});

afterEach(() => {
  cleanup();
  vi.stubGlobal("__APIWEAVE_SCHEDULE__", undefined);
});

describe("ProjectScheduleDialog", () => {
  it("shows the workflows, secrets and destinations as a list and saves exactly what is shown", async () => {
    const shown = [
      secretUse({
        workflowName: "Checkout <b>bold</b>",
        secretNames: ["API_TOKEN", "STRIPE_KEY"],
        destinations: ["https://api.example.com", "https://very-long-host.example.test"],
        runsScripts: true,
      }),
      secretUse({
        workflowId: "wf-2",
        workflowName: "Refunds",
        secretNames: ["REFUND_SECRET"],
        destinations: ["grpc://refunds.example.com:443"],
      }),
    ];
    preview.mockResolvedValue(shown);
    const onSave = vi.fn().mockResolvedValue(schedule());
    const { onSaved } = renderDialog({
      onSave,
      schedule: schedule({
        allowed: shown.map(({ workflowName: _, ...allowedUse }) => allowedUse),
      }),
    });

    expect(screen.getByText('Schedule "Checkout API"')).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Runs" })).toHaveValue("weekday");
    expect(screen.getByLabelText("Time")).toHaveValue("08:00");
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue("env-1");

    const list = await screen.findByRole("list");
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Checkout <b>bold</b>")).toBeInTheDocument();
    expect(rows[0]!.querySelector("b")).toBeNull();
    expect(within(rows[0]!).getByText("API_TOKEN, STRIPE_KEY")).toBeInTheDocument();
    expect(
      within(rows[0]!).getByText("to https://api.example.com, https://very-long-host.example.test"),
    ).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Its scripts can read these secrets.")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("to grpc://refunds.example.com:443")).toBeInTheDocument();
    expect(
      within(rows[1]!).queryByText("Its scripts can read these secrets."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Secrets sent while nobody is here" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Saving allows exactly this. If it changes, the run is refused until you save the schedule again.",
      ),
    ).toBeInTheDocument();
    expect(
      within(rows[0]!).getByText("Checkout <b>bold</b>").className,
    ).toContain("wrap-anywhere");
    expect(
      within(rows[0]!).getByText("to https://api.example.com, https://very-long-host.example.test")
        .className,
    ).toContain("wrap-anywhere");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      timing: { every: "weekday", hour: 8, minute: 0 },
      environmentId: "env-1",
      enabled: true,
      shown,
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("says when the workflows send no secrets, and that saving allows the list", async () => {
    renderDialog();

    expect(
      await screen.findByText("With this environment, these workflows send no secrets."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "If this changes, the run is refused until you save the schedule again.",
      ),
    ).toBeInTheDocument();
  });

  it("says when there is no environment that the workflows send no secrets", async () => {
    renderDialog({ schedule: schedule({ environmentId: null }), defaultEnvironmentId: null });

    expect(
      await screen.findByText("Without an environment, these workflows send no secrets."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "If this changes, the run is refused until you save the schedule again.",
      ),
    ).toBeInTheDocument();
  });

  it("asks again for another environment and never lets an older answer replace a newer one", async () => {
    const first = deferred<ScheduleSecretUse[]>();
    const second = deferred<ScheduleSecretUse[]>();
    const third = deferred<ScheduleSecretUse[]>();
    preview
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    renderDialog();
    const user = userEvent.setup();

    expect(screen.getByText("Reading what this project sends…")).toBeInTheDocument();
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));

    await user.selectOptions(screen.getByRole("combobox", { name: "Environment" }), "env-2");
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    await user.selectOptions(screen.getByRole("combobox", { name: "Environment" }), "env-3");
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(3));
    expect(preview).toHaveBeenNthCalledWith(3, {
      workspaceId: "ws-1",
      projectId: "p-1",
      environmentId: "env-3",
    });

    await act(async () => {
      third.resolve([secretUse({ workflowName: "QA only" })]);
    });
    expect(await screen.findByText("QA only")).toBeInTheDocument();

    await act(async () => {
      first.resolve([secretUse({ workflowName: "Staging only" })]);
      second.resolve([secretUse({ workflowName: "Production only" })]);
    });
    expect(screen.getByText("QA only")).toBeInTheDocument();
    expect(screen.queryByText("Staging only")).not.toBeInTheDocument();
    expect(screen.queryByText("Production only")).not.toBeInTheDocument();
  });

  it("is off while the preview reads and after it fails, and Try again reads once more", async () => {
    const pending = deferred<ScheduleSecretUse[]>();
    preview.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([]);
    renderDialog();

    expect(screen.getByText("Reading what this project sends…")).toBeInTheDocument();
    expect(screen.getByText("Save is off while the list is read.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await act(async () => {
      pending.reject(new Error("The environment could not be read"));
    });
    expect(await screen.findByText("The environment could not be read")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Save is off until the list is read.")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("With this environment, these workflows send no secrets.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Secrets sent while nobody is here" }),
      ).toHaveFocus(),
    );
  });

  it("keeps what was typed when save is refused for a changed list, and reads the list again", async () => {
    const shown = [secretUse()];
    const changed = [secretUse({ destinations: ["https://new.example.com"] })];
    preview.mockResolvedValueOnce(shown).mockResolvedValueOnce(changed);
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          `Error invoking remote method 'schedule:save': Error: ${SCHEDULE_SAVE_CONFLICT_MESSAGE}`,
        ),
      )
      .mockResolvedValueOnce(schedule());
    renderDialog({
      onSave,
      schedule: schedule({
        allowed: shown.map(({ workflowName: _, ...allowedUse }) => allowedUse),
      }),
    });
    const user = userEvent.setup();

    await screen.findByRole("list");
    await user.clear(screen.getByLabelText("Time"));
    await user.type(screen.getByLabelText("Time"), "09:30");
    expect(screen.getByLabelText("Time")).toHaveValue("09:30");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "What this project sends has changed. Look at the list and save again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    const list = await screen.findByRole("list");
    expect(list).toHaveTextContent("to New https://new.example.com");
    expect(screen.getByText("New since the last save is marked.")).toBeInTheDocument();
    expect(screen.getByLabelText("Time")).toHaveValue("09:30");
    expect(onSave).toHaveBeenCalledWith({
      timing: { every: "weekday", hour: 9, minute: 30 },
      environmentId: "env-1",
      enabled: true,
      shown,
    });
  });

  it("puts the changed-list notice above a long list, focuses it after reading again, and lets Save work", async () => {
    const twelve = Array.from({ length: 12 }, (_, index) =>
      secretUse({
        workflowId: `wf-${index + 1}`,
        workflowName: `Workflow ${index + 1}`,
      }),
    );
    const changed = twelve.map((use, index) =>
      index === 7 ? { ...use, destinations: ["https://new.example.com"] } : use,
    );
    preview.mockResolvedValueOnce(twelve).mockResolvedValueOnce(changed);
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error(SCHEDULE_SAVE_CONFLICT_MESSAGE))
      .mockResolvedValueOnce(schedule());
    const { onSaved } = renderDialog({ onSave });
    const user = userEvent.setup();

    const list = await screen.findByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    const scroll = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
      const conflictText = await screen.findByText(
        "What this project sends has changed. Look at the list and save again.",
      );
      const notice = conflictText.closest('[role="status"]') as HTMLElement | null;
      expect(notice).not.toBeNull();
      await waitFor(() => expect(notice!).toHaveFocus());
      expect(scroll).toHaveBeenCalled();
      const newList = await screen.findByRole("list");
      expect(
        notice!.compareDocumentPosition(newList) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(await screen.findByText("to https://new.example.com")).toBeInTheDocument();
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeEnabled();
      await user.click(save);
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(onSave).toHaveBeenLastCalledWith({
        timing: { every: "weekday", hour: 8, minute: 0 },
        environmentId: "env-1",
        enabled: true,
        shown: changed,
      });
      expect(onSaved).toHaveBeenCalledOnce();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("does not take focus from a field when the list is read again", async () => {
    const shown = [secretUse()];
    const next = deferred<ScheduleSecretUse[]>();
    preview.mockResolvedValueOnce(shown).mockReturnValueOnce(next.promise);
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error(SCHEDULE_SAVE_CONFLICT_MESSAGE));
    renderDialog({ onSave });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Save" }));
    await screen.findByText(
      "What this project sends has changed. Look at the list and save again.",
    );
    const time = screen.getByLabelText("Time");
    time.focus();
    await act(async () => {
      next.resolve([secretUse()]);
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    expect(time).toHaveFocus();
  });

  it("shows the tray sentence near Save as text only", async () => {
    renderDialog({ trayOff: true });
    await screen.findByText("With this environment, these workflows send no secrets.");

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Runs only while APIWeave is open.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
  });

  it("ties a field error to the Input it belongs to", async () => {
    renderDialog();
    await screen.findByText("With this environment, these workflows send no secrets.");

    const time = screen.getByLabelText("Time");
    fireEvent.change(time, { target: { value: "" } });

    const error = screen.getByText("Choose a time");
    expect(time).toHaveAttribute("aria-invalid", "true");
    expect(time.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows Day only for a weekly schedule, Monday first, and saves Sunday as 0", async () => {
    preview.mockResolvedValue([]);
    const onSave = vi.fn().mockResolvedValue(schedule());
    renderDialog({ onSave, schedule: schedule({ timing: { every: "day", hour: 8, minute: 0 } }) });
    const user = userEvent.setup();
    await screen.findByText("With this environment, these workflows send no secrets.");
    expect(screen.queryByRole("combobox", { name: "Day" })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Runs" }), "week");
    const day = screen.getByRole("combobox", { name: "Day" });
    expect(Array.from(day.querySelectorAll("option")).map((option) => option.textContent)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    await user.selectOptions(day, "0");
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "06:45" } });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith({
      timing: { every: "week", weekday: 0, hour: 6, minute: 45 },
      environmentId: "env-1",
      enabled: true,
      shown: [],
    });
  });

  it("shows Minute for an hourly schedule and saves it", async () => {
    const onSave = vi.fn().mockResolvedValue(schedule());
    renderDialog({ onSave });
    const user = userEvent.setup();
    await screen.findByText("With this environment, these workflows send no secrets.");

    await user.selectOptions(screen.getByRole("combobox", { name: "Runs" }), "hour");
    expect(screen.queryByLabelText("Time")).not.toBeInTheDocument();
    const minute = screen.getByLabelText("Minute");
    fireEvent.change(minute, { target: { value: "30" } });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith({
      timing: { every: "hour", minute: 30 },
      environmentId: "env-1",
      enabled: true,
      shown: [],
    });
  });

  it("starts new schedules with the environment chosen on the page", async () => {
    preview.mockResolvedValue([]);
    renderDialog({ schedule: null, defaultEnvironmentId: "env-2" });
    await screen.findByText("With this environment, these workflows send no secrets.");
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue("env-2");
    expect(preview).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      projectId: "p-1",
      environmentId: "env-2",
    });
  });

  it("clears the changed-list notice on a new Save and shows a later error instead", async () => {
    preview.mockResolvedValue([secretUse()]);
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error(SCHEDULE_SAVE_CONFLICT_MESSAGE))
      .mockRejectedValueOnce(new Error("Could not save the schedule"));
    renderDialog({ onSave });
    const user = userEvent.setup();

    await screen.findByRole("list");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "What this project sends has changed. Look at the list and save again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    const error = await screen.findByText("Could not save the schedule");
    expect(error).toBeInTheDocument();
    expect(
      error.compareDocumentPosition(screen.getByRole("list")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "What this project sends has changed. Look at the list and save again.",
      ),
    ).not.toBeInTheDocument();
  });

  it("says environments are being read until they are loaded, then says the environment was deleted", async () => {
    preview.mockResolvedValue([]);
    const { view } = renderDialog({
      environments: [],
      environmentsLoaded: false,
    });
    await screen.findByText("With this environment, these workflows send no secrets.");
    const options = () =>
      Array.from(
        screen
          .getByRole("combobox", { name: "Environment" })
          .querySelectorAll("option"),
      ).map((option) => option.textContent);
    expect(options()).toEqual(["No environment", "Reading environments…"]);

    view.rerender(
      <ProjectScheduleDialog
        workspaceId="ws-1"
        projectId="p-1"
        projectName="Checkout API"
        environments={[]}
        environmentsLoaded
        defaultEnvironmentId="env-1"
        schedule={schedule()}
        enabled
        trayOff={false}
        onSave={vi.fn().mockResolvedValue(schedule())}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(options()).toEqual(["No environment", "Environment was deleted"]);
  });

  it("labels the sent section by its heading and leaves the list unnamed", async () => {
    preview.mockResolvedValue([secretUse()]);
    renderDialog();

    const list = await screen.findByRole("list");
    expect(list).not.toHaveAttribute("aria-label");
    const section = screen.getByRole("region", {
      name: "Secrets sent while nobody is here",
    });
    expect(
      within(section).getByRole("heading", {
        name: "Secrets sent while nobody is here",
      }),
    ).toBeInTheDocument();
  });

  it("does not ask for a preview of a deleted environment and says so without Try again", async () => {
    renderDialog({ environments: [environment("env-2", "Production")] });

    await waitFor(() =>
      expect(
        screen.getAllByText("This environment was deleted. Choose another one."),
      ).toHaveLength(2),
    );
    expect(preview).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it.each<[string, Options, string | null]>([
    ["off schedule via Change", { schedule: schedule({ enabled: false, nextAt: null }), enabled: false }, "It stays off until you turn it on."],
    ["off schedule via the switch", { schedule: schedule({ enabled: false, nextAt: null }), enabled: true }, "Saving turns it on."],
    ["new schedule", { schedule: null }, "Saving turns it on."],
    ["schedule that is on", { schedule: schedule(), enabled: true }, null],
  ])("says in the footer what Save does to the switch: %s", async (_name, options, expected) => {
    renderDialog(options);
    await screen.findByText("With this environment, these workflows send no secrets.");

    if (expected === null) {
      expect(screen.queryByText("It stays off until you turn it on.")).not.toBeInTheDocument();
      expect(screen.queryByText("Saving turns it on.")).not.toBeInTheDocument();
    } else {
      expect(screen.getByText(expected)).toBeInTheDocument();
    }
  });

  it("marks a new host, a new secret and new scripts since the last save", async () => {
    preview.mockResolvedValue([
      secretUse({
        secretNames: ["API_TOKEN", "STRIPE_KEY"],
        destinations: ["https://api.example.com", "https://new.example.com"],
        runsScripts: true,
      }),
    ]);
    renderDialog({
      schedule: schedule({
        allowed: [
          {
            workflowId: "wf-1",
            secretNames: ["API_TOKEN"],
            destinations: ["https://api.example.com"],
            runsScripts: false,
          },
        ],
      }),
    });

    const list = await screen.findByRole("list");
    expect(screen.getByText("New since the last save is marked.")).toBeInTheDocument();
    const row = within(list).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent("API_TOKEN, New STRIPE_KEY");
    expect(row).toHaveTextContent("to https://api.example.com, New https://new.example.com");
    expect(
      within(row).getByText("New: its scripts can read these secrets."),
    ).toBeInTheDocument();
  });

  it("marks a new workflow once, first in the list", async () => {
    const allowed = [
      {
        workflowId: "wf-old",
        secretNames: ["API_TOKEN"],
        destinations: ["https://api.example.com"],
        runsScripts: false,
      },
    ];
    preview.mockResolvedValue([
      secretUse({ workflowId: "wf-old", workflowName: "Older workflow" }),
      secretUse({ workflowId: "wf-new", workflowName: "Newer workflow" }),
    ]);
    renderDialog({ schedule: schedule({ allowed }) });

    const list = await screen.findByRole("list");
    expect(screen.getByText("New since the last save is marked.")).toBeInTheDocument();
    const rows = within(list).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Newer workflow")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("New")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Older workflow")).toBeInTheDocument();
    expect(within(rows[1]!).queryByText("New")).not.toBeInTheDocument();
  });

  it("marks nothing for a new schedule", async () => {
    preview.mockResolvedValue([secretUse()]);
    renderDialog({ schedule: null });

    const list = await screen.findByRole("list");
    expect(
      screen.queryByText("New since the last save is marked."),
    ).not.toBeInTheDocument();
    expect(within(list).queryByText("New")).not.toBeInTheDocument();
  });

  it("keeps the schedule it opened with when new schedule data arrives", async () => {
    preview.mockResolvedValue([]);
    const { view } = renderDialog();
    const user = userEvent.setup();
    await screen.findByText("With this environment, these workflows send no secrets.");

    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "09:15" } });
    await user.selectOptions(screen.getByRole("combobox", { name: "Environment" }), "env-2");

    view.rerender(
      <ProjectScheduleDialog
        workspaceId="ws-1"
        projectId="p-1"
        projectName="Checkout API"
        environments={ENVIRONMENTS}
        environmentsLoaded
        defaultEnvironmentId="env-1"
        schedule={schedule({
          timing: { every: "weekday", hour: 7, minute: 0 },
          environmentId: "env-3",
        })}
        enabled
        trayOff={false}
        onSave={vi.fn().mockResolvedValue(schedule())}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Time")).toHaveValue("09:15");
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue("env-2");
  });
});
