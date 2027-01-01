import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ProjectScheduleSave } from "@shared/types/ProjectScheduleSave";

const mocks = vi.hoisted(() => ({
  isAvailable: vi.fn(),
  get: vi.fn(),
  preview: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  listener: null as ((run: ProjectRun) => void) | null,
}));

vi.mock("../utils/apiweaveClient", () => ({
  schedule: {
    isAvailable: mocks.isAvailable,
    get: mocks.get,
    preview: mocks.preview,
    save: mocks.save,
    remove: mocks.remove,
  },
  onProjectRunChanged: (callback: (run: ProjectRun) => void) => {
    mocks.listener = callback;
    return () => {
      mocks.listener = null;
    };
  },
}));

import { useProjectSchedule } from "./useProjectSchedule";

const schedule = (over: Partial<ProjectSchedule> = {}): ProjectSchedule => ({
  projectId: "p-1",
  timing: { every: "day", hour: 8, minute: 0 },
  environmentId: null,
  enabled: true,
  allowed: [],
  changed: false,
  nextAt: "2027-01-04T07:00:00.000Z",
  missed: null,
  ...over,
});

const savedInput: Omit<ProjectScheduleSave, "workspaceId" | "projectId"> = {
  timing: { every: "weekday", hour: 9, minute: 30 },
  environmentId: "env-1",
  enabled: true,
  shown: [],
};

beforeEach(() => {
  for (const fn of Object.values(mocks)) {
    if (typeof fn === "function") vi.mocked(fn).mockReset();
  }
  mocks.listener = null;
  mocks.isAvailable.mockReturnValue(true);
  mocks.get.mockResolvedValue(schedule());
  mocks.save.mockResolvedValue(schedule());
  mocks.remove.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useProjectSchedule", () => {
  it("stays unloaded without the desktop bridge", async () => {
    mocks.isAvailable.mockReturnValue(false);
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await act(async () => undefined);
    expect(result.current.loaded).toBe(false);
    expect(result.current.schedule).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("reports a failed first read, and clears it when a later read works", async () => {
    mocks.get.mockRejectedValueOnce(new Error("no schedule")).mockResolvedValueOnce(schedule());
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.loaded).toBe(false);

    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.failed).toBe(false);
    expect(result.current.loaded).toBe(true);
    expect(result.current.schedule).toEqual(schedule());
  });

  it("loads the project's schedule and marks it loaded even when there is none", async () => {
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(mocks.get).toHaveBeenCalledWith({ workspaceId: "ws-1", projectId: "p-1" });
    expect(result.current.schedule).toEqual(schedule());

    mocks.get.mockResolvedValue(null);
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.loaded).toBe(true);
    expect(result.current.schedule).toBeNull();
  });

  it("reads again after a project run of this project, and when the window gets focus", async () => {
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const calls = mocks.get.mock.calls.length;

    act(() => {
      mocks.listener?.({ workspaceId: "ws-1", projectId: "p-other" } as ProjectRun);
    });
    expect(mocks.get).toHaveBeenCalledTimes(calls);

    act(() => {
      mocks.listener?.({ workspaceId: "ws-1", projectId: "p-1" } as ProjectRun);
    });
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(calls + 1));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(calls + 2));
  });

  it("reads again every 30 seconds while enabled, and stops after unmount", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    mocks.get.mockResolvedValue(schedule({ enabled: true }));
    const { result, unmount } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.loaded).toBe(true);
    const calls = mocks.get.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.get).toHaveBeenCalledTimes(calls + 1);

    unmount();
    vi.advanceTimersByTime(30_000);
    await Promise.resolve();
    expect(mocks.get).toHaveBeenCalledTimes(calls + 1);
  });

  it("does not read every 30 seconds while the schedule is off", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    mocks.get.mockResolvedValue(schedule({ enabled: false, nextAt: null }));
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.loaded).toBe(true);
    const calls = mocks.get.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(mocks.get).toHaveBeenCalledTimes(calls);
  });

  it("saves for the current project and updates what is shown", async () => {
    const updated = schedule({ timing: savedInput.timing, enabled: false });
    mocks.save.mockResolvedValue(updated);
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.save(savedInput);
    });
    expect(mocks.save).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      projectId: "p-1",
      ...savedInput,
    });
    expect(result.current.schedule).toEqual(updated);
  });

  it("removes for the current project and shows no schedule", async () => {
    const { result } = renderHook(() => useProjectSchedule("ws-1", "p-1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.remove();
    });
    expect(mocks.remove).toHaveBeenCalledWith({ workspaceId: "ws-1", projectId: "p-1" });
    expect(result.current.schedule).toBeNull();
    expect(result.current.loaded).toBe(true);
  });
});
