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
    useRunOverviewPrefsStore.getState().setFilter("ws-2", "slower");

    expect(useRunOverviewPrefsStore.getState().byWorkspace).toEqual({
      "ws-1": { filter: "failing", sort: "name" },
      "ws-2": { filter: "slower", sort: "latest" },
    });
    const stored = JSON.parse(localStorage.getItem("apiweave:v1:runOverviewPrefs") ?? "{}") as {
      state?: { byWorkspace?: unknown };
    };
    expect(stored.state?.byWorkspace).toEqual({
      "ws-1": { filter: "failing", sort: "name" },
      "ws-2": { filter: "slower", sort: "latest" },
    });
  });
});
