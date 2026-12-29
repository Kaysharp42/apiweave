import { afterEach, describe, expect, it, vi } from "vitest";
import type { Workflow } from "@shared/types/Workflow";
import useTabStore from "../stores/TabStore";
import { downloadTextFile } from "./downloadFile";
import { downloadUnsavedWork } from "./downloadUnsavedWork";

vi.mock("./downloadFile", () => ({ downloadTextFile: vi.fn() }));

afterEach(() => useTabStore.setState({ tabs: [] }));

describe("downloadUnsavedWork", () => {
  it("saves a file for every workflow with unsaved changes, and none for the others", () => {
    const tab = (name: string, unsaved: boolean) => ({
      id: name,
      workflowId: name,
      workspaceId: "ws",
      name,
      isDirty: unsaved,
      ...(unsaved ? { draft: { workflowId: name, name, nodes: [], edges: [], variables: {} } as unknown as Workflow } : {}),
    });
    useTabStore.setState({ tabs: [tab("First", true), tab("Saved", false), tab("Second", true)] });

    downloadUnsavedWork();

    expect(vi.mocked(downloadTextFile).mock.calls.map(([file]) => file)).toEqual(["First_unsaved.json", "Second_unsaved.json"]);
  });
});
