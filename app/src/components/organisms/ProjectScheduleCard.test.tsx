import "../../__tests__/setup";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ScopedEnvironment } from "../../types";
import { ProjectScheduleCard } from "./ProjectScheduleCard";

const environment: ScopedEnvironment = {
  environmentId: "env-1",
  name: "Staging",
  variables: {},
  scopeType: "workspace",
  scopeId: "ws-1",
  isDefault: true,
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-01T10:00:00.000Z",
};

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

let getSchedule: ReturnType<typeof vi.fn>;
let previewSchedule: ReturnType<typeof vi.fn>;
let saveSchedule: ReturnType<typeof vi.fn>;
let removeSchedule: ReturnType<typeof vi.fn>;
let getBackground: ReturnType<typeof vi.fn>;

function installBridge() {
  vi.stubGlobal("__APIWEAVE_SCHEDULE__", {
    get: getSchedule,
    preview: previewSchedule,
    save: saveSchedule,
    remove: removeSchedule,
    onOpen: () => () => undefined,
  });
  vi.stubGlobal("__APIWEAVE_DESKTOP__", { getBackground });
}

function card(
  environments: readonly ScopedEnvironment[] = [environment],
  environmentsLoaded = true,
) {
  return (
    <MemoryRouter>
      <ProjectScheduleCard
        workspaceId="ws-1"
        projectId="p-1"
        projectName="Checkout API"
        environments={environments}
        environmentsLoaded={environmentsLoaded}
        defaultEnvironmentId="env-1"
        backgroundHref="/personal/ws/settings/background"
      />
    </MemoryRouter>
  );
}

function renderCard(
  environments: readonly ScopedEnvironment[] = [environment],
  environmentsLoaded = true,
) {
  return render(card(environments, environmentsLoaded));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 4, 7, 0));
  getSchedule = vi.fn().mockResolvedValue(null);
  previewSchedule = vi.fn().mockResolvedValue([]);
  saveSchedule = vi.fn().mockImplementation(async (input) => schedule(input));
  removeSchedule = vi.fn().mockResolvedValue(undefined);
  getBackground = vi.fn().mockResolvedValue({ closeToTray: true, openAtLogin: false });
  installBridge();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.stubGlobal("__APIWEAVE_SCHEDULE__", undefined);
  vi.stubGlobal("__APIWEAVE_DESKTOP__", undefined);
});

describe("ProjectScheduleCard", () => {
  it("shows the empty state without the tray sentence", async () => {
    getBackground.mockResolvedValue({ closeToTray: false, openAtLogin: false });
    renderCard();

    expect(await screen.findByText("This project runs only when you start it.")).toBeInTheDocument();
    await waitFor(() => expect(getBackground).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Schedule…" })).toBeInTheDocument();
    expect(screen.queryByText(/Runs only while APIWeave is open/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Keep it in the tray" })).not.toBeInTheDocument();
  });

  it("shows the tray sentence with its link while the tray is off", async () => {
    getSchedule.mockResolvedValue(schedule());
    getBackground.mockResolvedValue({ closeToTray: false, openAtLogin: false });
    renderCard();
    await screen.findByText("Every weekday at 08:00 · Staging");
    expect(await screen.findByText(/Runs only while APIWeave is open\./)).toBeInTheDocument();
    const trayLink = screen.getByRole("link", { name: "Keep it in the tray" });
    expect(trayLink).toHaveAttribute("href", "/personal/ws/settings/background");
    expect(trayLink).toHaveClass("text-primary", "underline", "underline-offset-2");
  });

  it("shows the sentence without a link where getBackground is absent", async () => {
    getSchedule.mockResolvedValue(schedule());
    vi.stubGlobal("__APIWEAVE_DESKTOP__", undefined);
    renderCard();
    await screen.findByText("Every weekday at 08:00 · Staging");
    expect(await screen.findByText(/Runs only while APIWeave is open\./)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Keep it in the tray" })).not.toBeInTheDocument();
  });

  it("shows one schedule with timing, next run, switch, change and remove in the menu", async () => {
    getSchedule.mockResolvedValue(schedule());
    renderCard();

    expect(await screen.findByText("Every weekday at 08:00 · Staging")).toBeInTheDocument();
    expect(screen.getByText("Next: today, 08:00")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Schedule" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Change…" })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More schedule actions" }));
    expect(await screen.findByRole("menuitem", { name: "Remove" })).toBeInTheDocument();
    expect(screen.queryByText("Runs only while APIWeave is open.")).not.toBeInTheDocument();
  });

  it("shows Off for an off schedule and names the switch Schedule", async () => {
    getSchedule.mockResolvedValue(schedule({ enabled: false, nextAt: null }));
    renderCard();
    expect(await screen.findByText("Off", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Schedule" })).not.toBeChecked();
  });

  it.each<[string, ProjectSchedule["missed"], string]>([
    ["closed", { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "closed" }, "Missed on Friday 1 January, 08:00: APIWeave was not running, or the computer was asleep."],
    ["running", { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "running" }, "Missed on Friday 1 January, 08:00: the last run was still going."],
    ["refused", { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "refused" }, "Not run on Friday 1 January, 08:00: it could not start. Run the project with Staging to see why."],
  ])("shows the missed line for %s as a warning", async (_name, missed, text) => {
    getSchedule.mockResolvedValue(schedule({ missed }));
    renderCard();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("warns when its environment was deleted and never calls it No environment", async () => {
    getSchedule.mockResolvedValue(schedule({ environmentId: "env-gone" }));
    renderCard();
    expect(await screen.findByText("Its environment was deleted. Choose another one.")).toBeInTheDocument();
    expect(screen.queryByText(/No environment/)).not.toBeInTheDocument();
    expect(screen.getByText("Every weekday at 08:00")).toBeInTheDocument();
  });

  it("does not warn about a missing environment until the workspace's environments are loaded", async () => {
    getSchedule.mockResolvedValue(schedule({ environmentId: "env-gone" }));
    const { rerender } = renderCard([], false);
    expect(await screen.findByText("Every weekday at 08:00")).toBeInTheDocument();
    expect(screen.queryByText("Its environment was deleted. Choose another one.")).not.toBeInTheDocument();

    rerender(card([], true));
    expect(await screen.findByText("Its environment was deleted. Choose another one.")).toBeInTheDocument();
  });

  it("switching on opens the dialog and sends nothing", async () => {
    getSchedule.mockResolvedValue(schedule({ enabled: false, nextAt: null }));
    getBackground.mockResolvedValue({ closeToTray: false, openAtLogin: false });
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("Off", { selector: "p" });

    await user.click(screen.getByRole("switch", { name: "Schedule" }));
    expect(saveSchedule).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Change…" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText('Schedule "Checkout API"')).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Runs only while APIWeave is open.")).toBeInTheDocument();
    expect(previewSchedule).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      projectId: "p-1",
      environmentId: "env-1",
    });
  });

  it("returns focus to the switch after the first save replaces the button that opened the dialog", async () => {
    getSchedule.mockResolvedValue(null);
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("This project runs only when you start it.");

    await user.click(screen.getByRole("button", { name: "Schedule…" }));
    await screen.findByText("With this environment, these workflows send no secrets.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("switch", { name: "Schedule" })).toHaveFocus());
  });

  it("returns focus to the Change button that opened the dialog after a save", async () => {
    getSchedule.mockResolvedValue(schedule());
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("Every weekday at 08:00 · Staging");

    const change = screen.getByRole("button", { name: "Change…" });
    await user.click(change);
    await screen.findByText("With this environment, these workflows send no secrets.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(change).toHaveFocus());
  });

  it("keeps the fields the person is filling in when a newer schedule read arrives", async () => {
    getSchedule.mockResolvedValue(schedule());
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("Every weekday at 08:00 · Staging");
    await user.click(screen.getByRole("button", { name: "Change…" }));
    await screen.findByText("With this environment, these workflows send no secrets.");

    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "09:30" } });
    getSchedule.mockResolvedValue(
      schedule({ timing: { every: "weekday", hour: 7, minute: 0 } }),
    );
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(getSchedule).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Time")).toHaveValue("09:30");
  });

  it("names the environment in a refused time", async () => {
    getSchedule.mockResolvedValue(
      schedule({
        environmentId: null,
        missed: { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "refused" },
      }),
    );
    renderCard();
    expect(
      await screen.findByText(
        "Not run on Friday 1 January, 08:00: it could not start. Run the project without an environment to see why.",
      ),
    ).toBeInTheDocument();
  });

  it("shows only the deleted-environment notice when a refused time's environment is gone", async () => {
    getSchedule.mockResolvedValue(
      schedule({
        environmentId: "env-gone",
        missed: { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "refused" },
      }),
    );
    renderCard();
    expect(await screen.findByText("Its environment was deleted. Choose another one.")).toBeInTheDocument();
    expect(screen.queryByText(/Not run on/)).not.toBeInTheDocument();
  });

  it("shows a Try again card when the schedule cannot be read, and only the missing bridge hides it", async () => {
    getSchedule.mockRejectedValueOnce(new Error("no schedule")).mockResolvedValueOnce(null);
    const user = userEvent.setup();
    renderCard();

    expect(await screen.findByText("The schedule could not be read.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This project runs only when you start it.")).toBeInTheDocument();

    cleanup();
    vi.stubGlobal("__APIWEAVE_SCHEDULE__", undefined);
    renderCard();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText("The schedule could not be read.")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Schedule" })).not.toBeInTheDocument();
  });

  it("shows the changed notice with Look at the list…, which opens the dialog", async () => {
    getSchedule.mockResolvedValue(
      schedule({
        changed: true,
        missed: { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "refused" },
      }),
    );
    const user = userEvent.setup();
    renderCard();

    expect(
      await screen.findByText(
        "What this project sends has changed since the schedule was saved. The next run is refused until you look at the list and save again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Not run on/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Look at the list…" }));
    expect(screen.getByText('Schedule "Checkout API"')).toBeInTheDocument();
    expect(previewSchedule).toHaveBeenCalled();
  });

  it("does not show the changed notice without changed or while the environment is gone", async () => {
    getSchedule.mockResolvedValue(schedule());
    renderCard();
    expect(await screen.findByText("Every weekday at 08:00 · Staging")).toBeInTheDocument();
    expect(screen.queryByText(/What this project sends has changed/)).not.toBeInTheDocument();

    cleanup();
    getSchedule.mockResolvedValue(schedule({ changed: true, environmentId: "env-gone" }));
    renderCard();
    expect(await screen.findByText("Its environment was deleted. Choose another one.")).toBeInTheDocument();
    expect(screen.queryByText(/What this project sends has changed/)).not.toBeInTheDocument();
  });

  it("puts the changed notice above another missed line", async () => {
    getSchedule.mockResolvedValue(
      schedule({
        changed: true,
        missed: { at: new Date(2027, 0, 1, 8, 0).toISOString(), reason: "closed" },
      }),
    );
    renderCard();

    const changed = await screen.findByText(/What this project sends has changed/);
    const missed = screen.getByText(/Missed on/);
    expect(
      changed.compareDocumentPosition(missed) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("turns off at once with enabled false and an empty shown list", async () => {
    getSchedule.mockResolvedValue(schedule());
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("Every weekday at 08:00 · Staging");

    await user.click(screen.getByRole("switch", { name: "Schedule" }));
    await waitFor(() =>
      expect(saveSchedule).toHaveBeenCalledWith({
        workspaceId: "ws-1",
        projectId: "p-1",
        timing: { every: "weekday", hour: 8, minute: 0 },
        environmentId: "env-1",
        enabled: false,
        shown: [],
      }),
    );
  });

  it("removes only after the confirmation", async () => {
    getSchedule.mockResolvedValue(schedule());
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("Every weekday at 08:00 · Staging");

    await user.click(screen.getByRole("button", { name: "More schedule actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(removeSchedule).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "More schedule actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    expect(removeSchedule).toHaveBeenCalledWith({ workspaceId: "ws-1", projectId: "p-1" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Schedule…" })).toHaveFocus());
  });
});
