import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasGraph } from "../types/CanvasGraph";
import type { CanvasNode } from "../types/CanvasNode";
import { canRecordAfter, canRepick, canRerecordFrom, firstNodeInChainOrder, removeStepsFrom, rerecordScope } from "./stepReplay";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const node = (id: string, type: string, config: Record<string, unknown> = {}, parentId?: string): CanvasNode => ({
  id,
  type,
  position: { x: 0, y: 0 },
  ...(parentId === undefined ? {} : { parentId, extent: "parent" as const }),
  data: { label: id, config },
});
const open = (id: string, parentId?: string): CanvasNode => node(id, "browser", { action: "navigate", url: "https://dev.test/" }, parentId);
const click = (id: string, parentId?: string): CanvasNode =>
  node(id, "browser", { action: "click", locator: { kind: "role", role: "button", name: id } }, parentId);
const positionedClick = (id: string, position: Record<string, unknown>): CanvasNode =>
  node(id, "browser", { action: "click", locator: { kind: "role", role: "button", name: id }, position });
const edge = (source: string, target: string, sourceHandle?: string): CanvasEdge => ({
  id: `${source}-${target}`,
  source,
  target,
  ...(sourceHandle === undefined ? {} : { sourceHandle }),
});

/** Start → open → a → b → api → c → End, the browser steps in one frame. */
function workflow(): CanvasGraph {
  return {
    nodes: [
      node("frame-recording-1", "group"),
      node("start", "start"),
      open("open", "frame-recording-1"),
      click("a", "frame-recording-1"),
      click("b", "frame-recording-1"),
      node("api", "http-request"),
      click("c"),
      node("end", "end"),
    ],
    edges: [edge("start", "open"), edge("open", "a"), edge("a", "b"), edge("b", "api"), edge("api", "c"), edge("c", "end")],
  };
}

describe("canRepick", () => {
  it.each([
    ["a click after a page is opened", "a", true],
    ["a click after an HTTP step, with a page opened earlier", "c", true],
    ["the step that opens the page", "open", false],
    ["an HTTP step", "api", false],
  ])("%s → %s", (_what, nodeId, expected) => {
    expect(canRepick(workflow(), nodeId)).toBe(expected);
  });

  it("is not offered when nothing before the step opens a page", () => {
    const graph: CanvasGraph = { nodes: [node("start", "start"), click("a")], edges: [edge("start", "a")] };
    expect(canRepick(graph, "a")).toBe(false);
  });

  it("is not offered on a step Start does not lead to, nor after a page opened off the path to it", () => {
    const graph = workflow();
    const loose: CanvasGraph = { nodes: [...graph.nodes, open("draft"), click("x")], edges: [...graph.edges, edge("draft", "x")] };
    expect(canRepick(loose, "x")).toBe(false);
    expect(canRerecordFrom(loose, "x")).toBe(false);
    // A page opened by a step Start does not lead to never opens in a run.
    const offPath: CanvasGraph = {
      nodes: [node("start", "start"), node("api", "http-request"), open("draft"), click("x")],
      edges: [edge("start", "api"), edge("api", "x"), edge("draft", "x")],
    };
    expect(canRepick(offPath, "x")).toBe(false);
  });

  it("is not offered when the rest of the step is invalid, since main would refuse the re-pick", () => {
    const graph = workflow();
    const invalid: CanvasGraph = {
      ...graph,
      nodes: graph.nodes.map((candidate) =>
        candidate.id === "a"
          ? { ...candidate, data: { ...candidate.data, config: { action: "click", locator: { kind: "role", role: "button", name: "a" }, button: "diagonal" } } }
          : candidate,
      ),
    };
    expect(canRepick(invalid, "a")).toBe(false);
  });

  it("is not offered on a click with a measured position, since its target is read-only; re-record still is", () => {
    const graph = workflow();
    const next: CanvasGraph = {
      ...graph,
      nodes: graph.nodes.map((candidate) =>
        candidate.id === "a"
          ? positionedClick("a", { status: "measured", x: 20, y: 50, width: 200, height: 100 })
          : candidate,
      ),
    };
    expect(canRepick(next, "a")).toBe(false);
    expect(canRerecordFrom(next, "a")).toBe(true);
  });

  it.each(["upload", "image-map", "unsupported-check", "click-unmeasured"] as const)(
    "is offered on a needs-review step with reason %s after a page is opened",
    (reason) => {
      const graph = workflow();
      const next: CanvasGraph = {
        ...graph,
        nodes: graph.nodes.map((candidate) =>
          candidate.id === "a"
            ? node("a", "browser", { action: "needs-review", reason })
            : candidate,
        ),
      };
      expect(canRepick(next, "a")).toBe(true);
      expect(canRerecordFrom(next, "a")).toBe(true);
    },
  );

  it.each(["popup", "delivery-unproven", "input-before-recorder"] as const)(
    "is hidden on a %s gap, which has no element to pick, and when no page is opened before it",
    (reason) => {
      const graph = workflow();
      const withGap: CanvasGraph = {
        ...graph,
        nodes: graph.nodes.map((candidate) =>
          candidate.id === "a"
            ? node("a", "browser", { action: "needs-review", reason, locator: { kind: "role", role: "button", name: "a" } })
            : candidate,
        ),
      };
      expect(canRepick(withGap, "a")).toBe(false);
      expect(canRerecordFrom(withGap, "a")).toBe(true);
    },
  );

  it("is hidden on a popup gap, which has no element to pick, and when no page is opened before it", () => {
    const graph = workflow();
    const popup: CanvasGraph = {
      ...graph,
      nodes: graph.nodes.map((candidate) =>
        candidate.id === "a"
          ? node("a", "browser", { action: "needs-review", reason: "popup" })
          : candidate,
      ),
    };
    expect(canRepick(popup, "a")).toBe(false);

    const beforePage: CanvasGraph = {
      nodes: [node("start", "start"), node("a", "browser", { action: "needs-review", reason: "upload" })],
      edges: [edge("start", "a")],
    };
    expect(canRepick(beforePage, "a")).toBe(false);
  });
});

describe("canRerecordFrom", () => {
  it.each([
    ["a step in a straight line", "a", true],
    ["a step after an HTTP step", "c", true],
    ["the first browser step: nothing opens a page before it", "open", false],
  ])("%s → %s", (_what, nodeId, expected) => {
    expect(canRerecordFrom(workflow(), nodeId)).toBe(expected);
  });

  it("is not offered where the new steps could not take the step's place", () => {
    const branch = workflow();
    // Reached from a condition's handle, or from a step that also leads elsewhere.
    expect(canRerecordFrom({ ...branch, edges: branch.edges.map((e) => (e.id === "open-a" ? edge("open", "a", "true") : e)) }, "a")).toBe(false);
    expect(canRerecordFrom({ ...branch, edges: [...branch.edges, edge("open", "api")] }, "a")).toBe(false);
    // Merged into from two places, or branching out itself.
    expect(canRerecordFrom({ ...branch, edges: [...branch.edges, edge("start", "a")] }, "a")).toBe(false);
    expect(canRerecordFrom({ ...branch, edges: [...branch.edges, edge("a", "end")] }, "a")).toBe(false);
  });
});

describe("canRecordAfter", () => {
  it.each([
    ["the step that opens the page: it runs in the replay", "open", true],
    ["a step in the middle of a chain", "a", true],
    ["an HTTP step after a page is opened", "api", true],
    ["the last step before End", "c", true],
    ["Start", "start", false],
    ["End", "end", false],
    ["a frame", "frame-recording-1", false],
  ])("%s → %s", (_what, nodeId, expected) => {
    expect(canRecordAfter(workflow(), nodeId)).toBe(expected);
  });

  it("is offered on a last step with nothing after it", () => {
    const graph = workflow();
    expect(canRecordAfter({ ...graph, edges: graph.edges.filter((e) => e.id !== "c-end") }, "c")).toBe(true);
  });

  it("is not offered before any browser step has opened a page", () => {
    const graph: CanvasGraph = { nodes: [node("start", "start"), node("api", "http-request"), open("open")], edges: [edge("start", "api"), edge("api", "open")] };
    expect(canRecordAfter(graph, "api")).toBe(false);
  });

  it("is not offered on a step Start does not lead to: a run never gets there", () => {
    const graph = workflow();
    const loose: CanvasGraph = {
      nodes: [...graph.nodes, open("draft"), node("draft-api", "http-request")],
      edges: [...graph.edges, edge("draft", "draft-api")],
    };
    expect(canRecordAfter(loose, "draft")).toBe(false);
    expect(canRecordAfter(loose, "draft-api")).toBe(false);
    expect(canRecordAfter({ ...graph, edges: graph.edges.filter((e) => e.id !== "start-open") }, "a")).toBe(false);
  });

  it("is not offered where the new steps would become a parallel branch", () => {
    const graph = workflow();
    // Two ways out, or one from a handle.
    expect(canRecordAfter({ ...graph, edges: [...graph.edges, edge("a", "end")] }, "a")).toBe(false);
    expect(canRecordAfter({ ...graph, edges: graph.edges.map((e) => (e.id === "a-b" ? edge("a", "b", "pass") : e)) }, "a")).toBe(false);
  });
});

describe("firstNodeInChainOrder", () => {
  it("finds the first matching node along edges from Start, not nodes-array order", () => {
    const graph: CanvasGraph = {
      nodes: [
        node("start", "start"),
        node("later", "browser", { action: "needs-review", reason: "upload" }),
        node("first", "browser", { action: "needs-review", reason: "popup" }),
        node("open", "browser", { action: "navigate", url: "https://dev.test/" }),
      ],
      edges: [edge("start", "open"), edge("open", "first"), edge("first", "later")],
    };
    expect(firstNodeInChainOrder(graph, (candidate) => candidate.data.config?.["action"] === "needs-review")).toBe("first");
  });

  it("falls back to nodes-array order for a match Start does not reach", () => {
    const graph: CanvasGraph = {
      nodes: [
        node("start", "start"),
        node("loose", "browser", { action: "needs-review", reason: "upload" }),
      ],
      edges: [],
    };
    expect(firstNodeInChainOrder(graph, (candidate) => candidate.data.config?.["action"] === "needs-review")).toBe("loose");
  });
});

describe("removeStepsFrom", () => {
  it("takes out the step and the browser steps after it up to another kind of step, and joins the gap", () => {
    const result = removeStepsFrom(workflow(), "a");
    expect(result?.anchorId).toBe("open");
    expect(result?.graph.nodes.map((n) => n.id)).toEqual(["frame-recording-1", "start", "open", "api", "c", "end"]);
    expect(result?.graph.edges.map((e) => [e.source, e.target])).toEqual([
      ["start", "open"],
      ["api", "c"],
      ["c", "end"],
      ["open", "api"],
    ]);
  });

  it("returns the frame the step was in, for the new steps to go back into", () => {
    expect(removeStepsFrom(workflow(), "a")?.frameId).toBe("frame-recording-1");
    expect(removeStepsFrom(workflow(), "c")?.frameId).toBeNull();
  });

  it("keeps the step's own frame even when it empties it, and takes out another frame it leaves empty", () => {
    const graph: CanvasGraph = {
      nodes: [
        node("start", "start"),
        open("open"),
        node("frame-recording-1", "group"),
        node("later", "group"),
        click("a", "frame-recording-1"),
        click("b", "frame-recording-1"),
        click("c", "later"),
        node("end", "end"),
      ],
      edges: [edge("start", "open"), edge("open", "a"), edge("a", "b"), edge("b", "c"), edge("c", "end")],
    };
    const result = removeStepsFrom(graph, "a");
    expect(result?.frameId).toBe("frame-recording-1");
    expect(result?.graph.nodes.map((n) => n.id)).toEqual(["start", "open", "frame-recording-1", "end"]);
    expect(result?.graph.edges.map((e) => [e.source, e.target])).toEqual([["start", "open"], ["open", "end"]]);
  });

  it("takes out a user-made group the replaced steps leave empty, and keeps one that still holds other nodes", () => {
    const build = (extra: CanvasNode[]): CanvasGraph => ({
      nodes: [node("start", "start"), open("open"), node("group-1", "group"), click("a", "group-1"), ...extra, node("end", "end")],
      edges: [edge("start", "open"), edge("open", "a"), edge("a", "end")],
    });
    expect(removeStepsFrom(build([]), "a")?.graph.nodes.map((n) => n.id)).toEqual(["start", "open", "end"]);
    expect(removeStepsFrom(build([click("keep", "group-1")]), "a")?.graph.nodes.map((n) => n.id)).toEqual(["start", "open", "group-1", "keep", "end"]);
  });

  it("returns no frame for a frame the user made, whose children are not on the recorder's grid", () => {
    const graph: CanvasGraph = {
      nodes: [node("start", "start"), open("open"), node("group-1", "group"), click("a", "group-1"), node("end", "end")],
      edges: [edge("start", "open"), edge("open", "a"), edge("a", "end")],
    };
    expect(removeStepsFrom(graph, "a")?.frameId).toBeNull();
  });

  it("returns no frame when the step's frame is not on the canvas", () => {
    const graph: CanvasGraph = {
      nodes: [node("start", "start"), open("open"), click("a", "gone"), node("end", "end")],
      edges: [edge("start", "open"), edge("open", "a"), edge("a", "end")],
    };
    expect(removeStepsFrom(graph, "a")?.frameId).toBeNull();
  });

  it("stops before a step two paths lead into, and leaves a last step with nothing after it unjoined", () => {
    const merged = workflow();
    merged.edges.push(edge("start", "b"));
    // `b` has two ways in, so it is not part of `a`'s straight line: only `a` goes, and `open` leads to `b`.
    const result1 = removeStepsFrom(merged, "a");
    expect(result1?.graph.nodes.map((n) => n.id)).toContain("b");
    expect(result1?.graph.edges.map((e) => [e.source, e.target])).toEqual(expect.arrayContaining([["open", "b"], ["start", "b"], ["b", "api"]]));
    expect(result1?.graph.nodes.map((n) => n.id)).not.toContain("a");

    const tail: CanvasGraph = { nodes: [node("start", "start"), open("open"), click("a")], edges: [edge("start", "open"), edge("open", "a")] };
    const result = removeStepsFrom(tail, "a");
    expect(result?.graph.edges.map((e) => [e.source, e.target])).toEqual([["start", "open"]]);
    expect(result?.anchorId).toBe("open");
  });
});

describe("rerecordScope", () => {
  it("returns the exact predecessor, replaced chain, successor, frame and digest of persisted action data", async () => {
    const expectedDigest = sha256(
      '[{"action":"click","locator":{"kind":"role","name":"a","role":"button"}},{"action":"click","locator":{"kind":"role","name":"b","role":"button"}}]',
    );
    const scope = await rerecordScope(workflow(), "a");
    expect(scope).toEqual({
      predecessorId: "open",
      replacedIds: ["a", "b"],
      successorId: "api",
      frameId: "frame-recording-1",
      digest: expectedDigest,
    });
    expect(Object.keys(scope ?? {}).sort()).toEqual(["digest", "frameId", "predecessorId", "replacedIds", "successorId"]);
    expect(scope?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await rerecordScope(workflow(), "a")).toEqual(scope);
  });

  it("is null on exactly the graphs removeStepsFrom refuses", async () => {
    const graph = workflow();
    const branched = { ...graph, edges: graph.edges.map((e) => (e.id === "open-a" ? edge("open", "a", "true") : e)) };
    const merged = { ...graph, edges: [...graph.edges, edge("start", "a")] };
    const branching = { ...graph, edges: [...graph.edges, edge("a", "end")] };
    for (const [candidate, nodeId] of [
      [graph, "open"],
      [graph, "api"],
      [graph, "missing"],
      [branched, "a"],
      [merged, "a"],
      [branching, "a"],
    ] as const) {
      expect(removeStepsFrom(candidate, nodeId)).toBeNull();
      expect(await rerecordScope(candidate, nodeId)).toBeNull();
    }
  });

  it("returns the step's original recording frame, never a user-made group or a missing frame", async () => {
    expect((await rerecordScope(workflow(), "a"))?.frameId).toBe("frame-recording-1");
    expect((await rerecordScope(workflow(), "c"))?.frameId).toBeNull();

    const userGrouped: CanvasGraph = {
      nodes: [node("start", "start"), open("open"), node("group-1", "group"), click("a", "group-1"), node("end", "end")],
      edges: [edge("start", "open"), edge("open", "a"), edge("a", "end")],
    };
    expect((await rerecordScope(userGrouped, "a"))?.frameId).toBeNull();

    const missingFrame: CanvasGraph = {
      nodes: [node("start", "start"), open("open"), click("a", "gone"), node("end", "end")],
      edges: [edge("start", "open"), edge("open", "a"), edge("a", "end")],
    };
    expect((await rerecordScope(missingFrame, "a"))?.frameId).toBeNull();
  });

  it("changes the digest when a replaced step's action changes under the same id", async () => {
    const before = await rerecordScope(workflow(), "a");
    const graph = workflow();
    const changed: CanvasGraph = {
      ...graph,
      nodes: graph.nodes.map((candidate) =>
        candidate.id === "a"
          ? node("a", "browser", { action: "click", locator: { kind: "role", role: "button", name: "Edited" } }, "frame-recording-1")
          : candidate,
      ),
    };
    const after = await rerecordScope(changed, "a");
    expect(after?.replacedIds).toEqual(before?.replacedIds);
    expect(after?.digest).not.toBe(before?.digest);
    expect(after).not.toEqual(before);
  });

  it("changes scope for structural changes to the chain, predecessor or successor", async () => {
    const base = await rerecordScope(workflow(), "a");

    const shortened: CanvasGraph = {
      nodes: workflow().nodes.filter((candidate) => candidate.id !== "b"),
      edges: [
        edge("start", "open"),
        edge("open", "a"),
        edge("a", "api"),
        edge("api", "c"),
        edge("c", "end"),
      ],
    };
    const afterShorten = await rerecordScope(shortened, "a");
    expect(afterShorten?.replacedIds).toEqual(["a"]);
    expect(afterShorten?.successorId).toBe("api");
    expect(afterShorten).not.toEqual(base);

    const extended = workflow();
    const withExtra: CanvasGraph = {
      nodes: [...extended.nodes, click("b2", "frame-recording-1")],
      edges: extended.edges
        .filter((candidate) => candidate.id !== "b-api")
        .concat([edge("b", "b2"), edge("b2", "api")]),
    };
    const afterExtend = await rerecordScope(withExtra, "a");
    expect(afterExtend?.replacedIds).toEqual(["a", "b", "b2"]);
    expect(afterExtend?.successorId).toBe("api");
    expect(afterExtend).not.toEqual(base);

    const withNewPredecessor: CanvasGraph = {
      nodes: [...extended.nodes, click("pre", "frame-recording-1")],
      edges: [
        edge("start", "open"),
        edge("open", "pre"),
        edge("pre", "a"),
        edge("a", "b"),
        edge("b", "api"),
        edge("api", "c"),
        edge("c", "end"),
      ],
    };
    const afterPredecessor = await rerecordScope(withNewPredecessor, "a");
    expect(afterPredecessor?.predecessorId).toBe("pre");
    expect(afterPredecessor).not.toEqual(base);
  });

  it("ignores layout, selection, labels, runtime data, unrelated edits, key order and array order", async () => {
    const base = await rerecordScope(workflow(), "a");
    const original = workflow();
    const reorderedConfig = {
      locator: { role: "button", name: "a", kind: "role" },
      action: "click",
    };
    const variant: CanvasGraph = {
      nodes: [...original.nodes].reverse().map((candidate) => {
        if (candidate.id === "a") {
          return {
            ...candidate,
            position: { x: 444, y: 555 },
            selected: true,
            width: 320,
            height: 190,
            data: {
              ...candidate.data,
              label: "Renamed by the user",
              config: reorderedConfig,
              executionStatus: "passed",
              executionResult: { ok: true },
              executionTimestamp: 123,
              invalid: false,
              runtimeOnly: "ignored",
            },
          };
        }
        if (candidate.id === "b") {
          return { ...candidate, position: { x: 900, y: 100 }, selected: true, data: { ...candidate.data, label: "B renamed" } };
        }
        if (candidate.id === "open") {
          return {
            ...candidate,
            position: { x: 99, y: 99 },
            selected: true,
            data: { ...candidate.data, label: "Open renamed", config: { url: "https://other.test/", action: "navigate" } },
          };
        }
        if (candidate.id === "c") {
          return {
            ...candidate,
            data: { ...candidate.data, config: { locator: { name: "other", role: "link", kind: "role" }, action: "click" } },
          };
        }
        return candidate;
      }),
      edges: [...original.edges].reverse().map((candidate, index) => ({ ...candidate, id: `renamed-edge-${index}`, label: "layout" })),
    };
    expect(await rerecordScope(variant, "a")).toEqual(base);
  });

  it("sorts nested object keys at every depth while preserving array order", async () => {
    const withConfig = (config: Record<string, unknown>): CanvasGraph => {
      const graph = workflow();
      return {
        ...graph,
        nodes: graph.nodes.map((candidate) =>
          candidate.id === "a" ? node("a", "browser", config, "frame-recording-1") : candidate,
        ),
      };
    };
    const locator = {
      kind: "role",
      role: "button",
      name: "a",
      within: {
        kind: "role",
        role: "dialog",
        name: "Dialog",
        nested: { z: 1, a: { y: 2, b: 3 } },
      },
    };
    const ordered = await rerecordScope(
      withConfig({ action: "click", locator, metadata: { z: 1, a: 2 }, values: ["one", "two"] }),
      "a",
    );
    const reordered = await rerecordScope(
      withConfig({
        values: ["one", "two"],
        metadata: { a: 2, z: 1 },
        locator: {
          within: { nested: { a: { b: 3, y: 2 }, z: 1 }, name: "Dialog", role: "dialog", kind: "role" },
          name: "a",
          role: "button",
          kind: "role",
        },
        action: "click",
      }),
      "a",
    );
    expect(reordered).toEqual(ordered);
    const reversedArray = await rerecordScope(
      withConfig({ metadata: { a: 2, z: 1 }, values: ["two", "one"], locator, action: "click" }),
      "a",
    );
    expect(reversedArray?.digest).not.toBe(ordered?.digest);
  });

  it("does not include raw action config data in the returned scope", async () => {
    const marker = "PRIVATE-RAW-MARKER-7f3a";
    const graph = workflow();
    const withMarker: CanvasGraph = {
      ...graph,
      nodes: graph.nodes.map((candidate) =>
        candidate.id === "a"
          ? node("a", "browser", { action: "fill", locator: { kind: "label", value: marker }, value: marker }, "frame-recording-1")
          : candidate,
      ),
    };
    const scope = await rerecordScope(withMarker, "a");
    expect(scope).not.toBeNull();
    expect(JSON.stringify(scope)).not.toContain(marker);
    expect(scope?.digest).not.toContain(marker);
  });
});
