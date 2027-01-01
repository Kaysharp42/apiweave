import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScheduleOpenEvent } from "@shared/types/ScheduleOpenEvent";
import { useScheduleNotificationOpen } from "./useScheduleNotificationOpen";

const navigate = vi.fn();
vi.mock("react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ currentOrg: null }),
}));

afterEach(() => {
  delete window.__APIWEAVE_SCHEDULE__;
});

describe("useScheduleNotificationOpen", () => {
  it("opens the project of the notification that was clicked, also in another workspace", () => {
    let click: ((event: ScheduleOpenEvent) => void) | undefined;
    window.__APIWEAVE_SCHEDULE__ = {
      onOpen: (callback: (event: ScheduleOpenEvent) => void) => {
        click = callback;
        return () => undefined;
      },
    } as never;
    renderHook(() => useScheduleNotificationOpen());

    click!({ workspaceSlug: "payments", projectId: "p-1" });

    expect(navigate).toHaveBeenCalledWith("/personal/payments/projects/p-1");
  });
});
