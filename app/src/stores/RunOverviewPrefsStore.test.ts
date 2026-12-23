import { beforeEach, describe, expect, it } from "vitest";
import useRunOverviewPrefsStore from "./RunOverviewPrefsStore";

describe("RunOverviewPrefsStore", () => {
  beforeEach(() => {
    useRunOverviewPrefsStore.setState({ byWorkspace: {} });
    localStorage.clear();
  });

  it("keeps filter and sort per workspace and persists them", () => {
    const store = useRunOverviewPrefsStore.getState();
    store.setFilter("ws-1", "failing");
    store.setSort("ws-1", "name");
    useRunOverviewPrefsStore.getState().setTab("ws-3", "operations");
    useRunOverviewPrefsStore.getState().setOperationsFilter("ws-3", "slower");
    useRunOverviewPrefsStore.getState().setFilter("ws-2", "slower");

    expect(useRunOverviewPrefsStore.getState().byWorkspace["ws-3"]).toEqual({ filter: "all", sort: "latest", tab: "operations", operationsFilter: "slower" });
    expect(useRunOverviewPrefsStore.getState().byWorkspace).toMatchObject({
      "ws-1": { filter: "failing", sort: "name", tab: "workflows", operationsFilter: "all" },
      "ws-2": { filter: "slower", sort: "latest", tab: "workflows", operationsFilter: "all" },
    });
    const stored = JSON.parse(localStorage.getItem("apiweave:v1:runOverviewPrefs") ?? "{}") as {
      state?: { byWorkspace?: unknown };
    };
    expect(stored.state?.byWorkspace).toMatchObject({
      "ws-1": { filter: "failing", sort: "name", tab: "workflows", operationsFilter: "all" },
      "ws-2": { filter: "slower", sort: "latest", tab: "workflows", operationsFilter: "all" },
    });
  });
});
