import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Edge, Node, Viewport } from "@xyflow/react";
import useRunCamera from "./useRunCamera";
import {
  centreOf,
  screenDiagonalPx,
  COMFORT_ZOOM,
  CROSS_PAN_SCREENS_PER_S,
  FOLLOW_PADDING_PX,
  MIN_READABLE_ZOOM,
} from "../utils/runCamera";
import {
  CanvasCornerGutter,
  CanvasToolbarBand,
  MiniMapSize,
  WHOLE_VIEW_SIDE_MARGIN_PX,
} from "../constants/CanvasChrome";
import type { CameraViewport } from "../types/CameraViewport";
import useCanvasSurfaceStore from "../stores/CanvasSurfaceStore";

/**
 * The hook's job is *what* the camera is aimed at and *when* it is allowed to
 * move — the motion itself belongs to `runCamera` and is tested there. So these
 * assert about where the viewport ends up and what it does on the way, never
 * about a particular curve: they would fail if the hook attended to the wrong
 * nodes or ignored the user, and would not churn if the springs were retuned.
 */

const CANVAS = { width: 1600, height: 1000 };

const cameraBox: CameraViewport = {
  width: CANVAS.width,
  height: CANVAS.height,
  insetTop: CanvasToolbarBand,
  insetBottom: MiniMapSize.height + CanvasCornerGutter * 2,
};

/** Far enough out that a node is a speck — the view the camera exists to fix. */
const OVERVIEW_ZOOM = 0.08;

/** Somewhere a person might reasonably have left the canvas, node text legible:
 * the zoom the canvas itself opens at. */
const WORKING_ZOOM = 0.8;

/** Node pitch of a real auto-layout, so "the next node along" means what it means
 * on the canvas rather than an arbitrary distance. */
const PITCH = 420;

/** The size every node in these tests is given, matching the app's fallback. */
const NODE = { width: 280, height: 120 } as const;

function makeNode(id: string, x: number, y = 0): Node {
  return {
    id,
    position: { x, y },
    width: NODE.width,
    height: NODE.height,
    data: {},
  };
}

/** The centre of a node, which is what the camera aims at. */
function centreX(node: Node): number {
  return node.position.x + NODE.width / 2;
}

const start = makeNode("start", 0);
const neighbour = makeNode("near", PITCH);
const third = makeNode("mid", PITCH * 2);
const faraway = makeNode("far", PITCH * 30);
const allNodes = [start, neighbour, third, faraway];

/** An unlinked node far along: it makes a graph too large to be watched from one
 * place, so what a test puts beside it is followed. */
const beyond = makeNode("beyond", PITCH * 30);

function link(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

/** One chain, so the camera has a single branch to follow. Which branch is the
 * subject is `runFronts`' decision and is tested there; here the graph exists so
 * that decision has an unambiguous answer. */
const allEdges = [
  link("start", "near"),
  link("near", "mid"),
  link("mid", "far"),
];
/** A ReactFlow stand-in that actually applies what it is given, so every
 * decision downstream is made against a viewport that really moved. */
function makeInstance(zoom = OVERVIEW_ZOOM) {
  let viewport: Viewport = { x: CANVAS.width / 2, y: CANVAS.height / 2, zoom };
  return {
    setViewport: vi.fn((next: Viewport) => {
      viewport = next;
    }),
    getViewport: () => viewport,
    get current() {
      return viewport;
    },
  };
}

type Instance = ReturnType<typeof makeInstance>;

function setup(nodes = allNodes, zoom = OVERVIEW_ZOOM, edges = allEdges) {
  const instance = makeInstance(zoom);
  const container = {
    getBoundingClientRect: () =>
      ({ width: CANVAS.width, height: CANVAS.height }) as DOMRect,
  } as HTMLElement;

  const rendered = renderHook(() =>
    useRunCamera({
      instanceRef: { current: instance },
      nodesRef: { current: nodes },
      edgesRef: { current: edges },
      containerRef: { current: container },
    }),
  );

  return { ...rendered, instance };
}

/** Let the camera have `ms` worth of frames. */
function frames(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** A run the user is watching closer than the camera would choose: they took the
 * canvas and resumed at the zoom it was at. */
function startClose(
  result: { current: ReturnType<typeof useRunCamera> },
  entry: string,
) {
  act(() => result.current.camera.onRunStart([entry]));
  act(() => result.current.suspend());
  act(() => result.current.resume());
}

/** Long enough for any move plus its ease-out to be over. */
function settle() {
  frames(6000);
}

/** Where the camera is looking now, in flow coordinates. */
function looking(instance: Instance) {
  return centreOf(instance.current, cameraBox);
}

/** How far right of the free area's centre a point currently appears. */
function offsetPx(instance: Instance, flowX: number): number {
  return (flowX - looking(instance).x) * instance.current.zoom;
}

/** How far below the free area's centre a point currently appears. */
function verticalOffsetPx(instance: Instance, flowY: number): number {
  return (flowY - looking(instance).y) * instance.current.zoom;
}

/** How much empty canvas sits right of a node's right edge, in screen pixels. */
function rightGapPx(instance: Instance, node: Node): number {
  return CANVAS.width / 2 - offsetPx(instance, node.position.x + NODE.width);
}

/** Half of the canvas the chrome leaves free — the band a node has to be in to
 * count as visible. */
const freeHalfHeightPx =
  (cameraBox.height - cameraBox.insetTop - cameraBox.insetBottom) / 2;

/** The centre of a node on the y axis, which `centreX` is for the x axis. */
function centreY(node: Node): number {
  return node.position.y + 60;
}

/** Every distinct zoom the viewport was ever put at. */
function zoomsSeen(instance: Instance): number[] {
  const seen: number[] = [];
  let last: number | null = null;
  for (const [viewport] of instance.setViewport.mock.calls) {
    if (last === null || Math.abs(last - viewport.zoom) > 1e-9) {
      seen.push(viewport.zoom);
      last = viewport.zoom;
    }
  }
  return seen;
}

beforeEach(() => {
  useCanvasSurfaceStore.setState({ isCovered: false });
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "Date",
      "performance",
    ],
  });
});

afterEach(() => {
  useCanvasSurfaceStore.setState({ isCovered: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useRunCamera", () => {
  it("does nothing at all until a run starts", () => {
    const { result, instance } = setup();

    act(() => {
      result.current.camera.onNodeShown("start", "running");
    });
    settle();

    expect(instance.setViewport).not.toHaveBeenCalled();
    expect(result.current.isFollowing).toBe(false);
  });

  it("glides in to the entry point from an overview", () => {
    const { result, instance } = setup();

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    expect(result.current.isFollowing).toBe(true);

    // Not a jump: the establishing move takes many frames, and it is a way
    // through the zooms rather than a step between two of them.
    frames(100);
    expect(instance.setViewport.mock.calls.length).toBeGreaterThan(3);
    expect(instance.current.zoom).toBeGreaterThan(OVERVIEW_ZOOM);
    expect(instance.current.zoom).toBeLessThan(COMFORT_ZOOM);

    settle();
    expect(instance.current.zoom).toBeCloseTo(COMFORT_ZOOM, 2);
    // The entry point is where the graph begins, so it is framed one margin in
    // from the left rather than in the middle with empty canvas before it.
    expect(CANVAS.width / 2 + offsetPx(instance, start.position.x)).toBeCloseTo(
      WHOLE_VIEW_SIDE_MARGIN_PX,
      -1,
    );
  });

  it("steps back when a run starts, however close the canvas was", () => {
    const { result, instance } = setup(allNodes, WORKING_ZOOM);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();

    expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);
  });

  it("only moves down through rows a little wider than the view", () => {
    // Twelve columns are wider than the canvas at the comfortable zoom, and still
    // read from far enough out to fit.
    const rows = Array.from({ length: 200 }, (_, i) =>
      makeNode(`r${i}`, (i % 12) * PITCH, Math.floor(i / 12) * 260),
    );
    const edges = rows.slice(1).map((node, i) => link(rows[i]!.id, node.id));
    const { result, instance } = setup(rows, OVERVIEW_ZOOM, edges);

    act(() => result.current.camera.onRunStart(["r0"]));
    settle();
    const opened = looking(instance);
    expect(instance.current.zoom).toBeLessThan(COMFORT_ZOOM);

    for (const { id } of rows.slice(1)) {
      act(() => result.current.camera.onNodeShown(id, "running"));
      frames(300);
      act(() => result.current.camera.onNodeShown(id, "success"));
      frames(300);
      expect(
        Math.abs(looking(instance).x - opened.x) * instance.current.zoom,
      ).toBeLessThan(2);
    }
    expect(looking(instance).y).toBeGreaterThan(opened.y);
  });

  it("keeps the closer zoom a user resumes with, for the whole run", () => {
    // The failure this replaced: rescaling to the camera's own preference and
    // back again, over and over.
    const { result, instance } = setup(allNodes, WORKING_ZOOM);

    startClose(result, "start");
    settle();

    for (const node of [neighbour, third]) {
      act(() => {
        result.current.camera.onNodeShown(node.id, "running");
      });
      frames(400);
      act(() => {
        result.current.camera.onNodeShown(node.id, "success");
      });
      settle();
    }

    expect(zoomsSeen(instance)).toEqual([WORKING_ZOOM]);
  });

  it("never zooms back in once it has zoomed out", () => {
    // A wide fan-out and then a lone node, repeatedly: the shape that used to
    // produce a full zoom round trip every couple of seconds.
    const wide = [
      makeNode("a", 0),
      makeNode("b", PITCH * 3),
      makeNode("c", PITCH * 6),
    ];
    const { result, instance } = setup(
      [...wide, neighbour, beyond],
      WORKING_ZOOM,
      [link("a", "b"), link("b", "c"), link("c", "near")],
    );

    startClose(result, "a");
    settle();

    for (let take = 0; take < 6; take += 1) {
      act(() => {
        for (const node of wide) {
          result.current.camera.onNodeShown(node.id, "running");
        }
      });
      frames(900);
      act(() => {
        for (const node of wide) {
          result.current.camera.onNodeShown(node.id, "success");
        }
        result.current.camera.onNodeShown("near", "running");
      });
      settle();
    }

    const zooms = zoomsSeen(instance);
    expect(zooms.length).toBeGreaterThan(1);
    expect([...zooms].sort((a, b) => b - a)).toEqual(zooms);
    expect(Math.min(...zooms)).toBeGreaterThanOrEqual(MIN_READABLE_ZOOM);
  });

  it("holds still for a node that is already on screen", () => {
    const { result, instance } = setup(allNodes, WORKING_ZOOM);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();
    const before = instance.current;
    instance.setViewport.mockClear();

    act(() => {
      result.current.camera.onNodeShown("near", "running");
    });
    settle();

    expect(instance.setViewport).not.toHaveBeenCalled();
    expect(instance.current).toEqual(before);
  });

  it("reports that it is mid-motion, and only then", () => {
    const { result } = setup();
    expect(result.current.isCameraMoving).toBe(false);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(100);
    expect(result.current.isCameraMoving).toBe(true);

    settle();
    expect(result.current.isCameraMoving).toBe(false);

    // A hand on the canvas mid-glide stops the motion, not just the following.
    act(() => {
      result.current.camera.onNodeShown("far", "running");
    });
    frames(50);
    expect(result.current.isCameraMoving).toBe(true);

    act(() => {
      result.current.onViewportInteraction(new MouseEvent("mousedown"));
    });
    expect(result.current.isCameraMoving).toBe(false);
  });

  it("stops asking for frames once there is nothing left to do", () => {
    const { result, instance } = setup(allNodes, WORKING_ZOOM);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();
    instance.setViewport.mockClear();
    frames(4000);

    expect(instance.setViewport).not.toHaveBeenCalled();
  });

  it("follows the run to a node that has left the frame", () => {
    // Far enough out of frame to owe a move, near enough that the move is a pan —
    // which is where the lead composition applies. A trip long enough to need a
    // crane move lands centred instead, and picks the lead up on its next
    // correction; that case is covered under "crossing" below.
    const out = makeNode("out", PITCH * 4);
    const { result, instance } = setup([start, out, beyond], WORKING_ZOOM, [
      link("start", "out"),
    ]);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();

    act(() => {
      result.current.camera.onNodeShown("out", "running");
    });
    settle();

    // On screen, and left of centre with the canvas it is heading into in view.
    const offset = offsetPx(instance, centreX(out));
    expect(Math.abs(offset)).toBeLessThan(CANVAS.width / 2);
    expect(offset).toBeLessThan(0);
  });

  it("flies to a branch too far away to pan to, and never jumps", () => {
    // What this replaced cut here, and once the aim started teleporting nearly
    // every correction tripped that threshold — 174 cuts in 63 seconds. Distance is
    // now paid for by pulling back rather than by skipping the journey.
    const { result, instance } = setup(allNodes, WORKING_ZOOM);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();
    const from = instance.current;
    instance.setViewport.mockClear();

    act(() => {
      result.current.camera.onNodeShown("far", "running");
    });

    // Sampled a frame at a time so a jump cannot hide between two samples.
    let previous = instance.current;
    let biggestStepPx = 0;
    for (let elapsed = 0; elapsed < 9000; elapsed += 16) {
      frames(16);
      const now = instance.current;
      const movedPx =
        Math.hypot(
          (now.x - previous.x) / now.zoom,
          (now.y - previous.y) / now.zoom,
        ) * now.zoom;
      biggestStepPx = Math.max(biggestStepPx, movedPx);
      previous = now;
    }

    expect(instance.setViewport.mock.calls.length).toBeGreaterThan(60);
    expect(Math.abs(instance.current.x - from.x)).toBeGreaterThan(CANVAS.width);
    // No single frame moves more than a camera move plausibly could.
    expect(biggestStepPx).toBeLessThan(CANVAS.width / 4);
    // And it pulled back to get there, then came back to the working zoom.
    expect(Math.min(...zoomsSeen(instance))).toBeLessThan(MIN_READABLE_ZOOM);
    expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);
  });

  describe("the user always wins", () => {
    it("stops the moment a hand lands on the canvas", () => {
      const { result, instance } = setup();

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      frames(100);

      act(() => {
        result.current.onViewportInteraction(new MouseEvent("mousedown"));
      });
      const taken = instance.current;
      settle();

      expect(result.current.isSuspended).toBe(true);
      expect(instance.current).toEqual(taken);
    });

    it("does not mistake its own frames for a hand", () => {
      const { result } = setup();

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      // The camera writes the viewport on every frame of this; a transform with
      // no source event behind it must never be mistaken for a hand.
      frames(500);
      act(() => {
        result.current.onViewportInteraction(null);
      });

      expect(result.current.isSuspended).toBe(false);
    });

    it("gives way to a viewport change it did not make", () => {
      // ReactFlow's own zoom and fit-view buttons move the canvas through a
      // transform with no source event, so `onMoveStart` never hears about them.
      // Without this the camera would quietly undo them on its next frame.
      const { result, instance } = setup();

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      frames(100);

      const elsewhere = { x: -4000, y: -2000, zoom: 0.3 };
      instance.setViewport(elsewhere);
      frames(500);

      expect(result.current.isSuspended).toBe(true);
      expect(instance.current).toEqual(elsewhere);
    });

    it("keeps tracking while suspended, and resumes onto the live front", () => {
      const { result, instance } = setup(allNodes, WORKING_ZOOM);

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.onViewportInteraction(new MouseEvent("mousedown"));
      });
      act(() => {
        result.current.camera.onNodeShown("mid", "running");
      });
      settle();

      act(() => {
        result.current.resume();
      });
      settle();

      expect(result.current.isSuspended).toBe(false);
      expect(Math.abs(offsetPx(instance, centreX(third)))).toBeLessThan(
        CANVAS.width / 2,
      );
    });

    it("takes resume literally, deadzone or no deadzone", () => {
      const { result, instance } = setup(allNodes, WORKING_ZOOM);

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.onViewportInteraction(new MouseEvent("mousedown"));
      });

      // Nudged by less than the camera would ever have followed on its own.
      const taken = instance.current;
      instance.setViewport({ ...taken, x: taken.x - 300 });
      instance.setViewport.mockClear();

      act(() => {
        result.current.resume();
      });
      settle();

      // Pressing the pill is a request to be taken there, so it moves back rather
      // than deciding the nudge was close enough.
      expect(instance.setViewport).toHaveBeenCalled();
      expect(Math.abs(instance.current.x - taken.x)).toBeLessThan(30);
    });
  });

  describe("end of run", () => {
    it("leaves the camera on the node the run finished at, right-aligned", () => {
      const { result, instance } = setup(allNodes, WORKING_ZOOM);

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.camera.onNodeShown("far", "running");
      });
      settle();

      act(() => {
        result.current.camera.onNodeShown("far", "success");
        result.current.camera.onRunSettled();
      });
      settle();

      // No pulling back out to the whole graph: the run is still being watched at
      // the zoom it started at — to within the tolerance the camera calls "stopped",
      // because getting there involved a crane move out and back.
      expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);
      // The last node is put one margin inside the frame's right edge, so the
      // canvas past the end of the run is not left empty, and the camera is on the
      // composition rather than on wherever the deadzone let it stop.
      expect(rightGapPx(instance, faraway)).toBeGreaterThanOrEqual(
        WHOLE_VIEW_SIDE_MARGIN_PX - 3,
      );
      expect(rightGapPx(instance, faraway)).toBeLessThanOrEqual(
        WHOLE_VIEW_SIDE_MARGIN_PX + 2,
      );
      expect(result.current.isFollowing).toBe(false);
    });

    it("still arrives when the run finished before the camera did", () => {
      const { result, instance } = setup(allNodes, WORKING_ZOOM);

      act(() => {
        result.current.camera.onRunStart(["start"]);
        result.current.camera.onNodeShown("mid", "running");
      });
      // Over almost at once — without the settling pass the camera would be left
      // holding on the entry point with the actual result off the edge.
      frames(80);
      act(() => {
        result.current.camera.onNodeShown("mid", "success");
        result.current.camera.onRunSettled();
      });
      settle();

      expect(Math.abs(offsetPx(instance, centreX(third)))).toBeLessThan(
        CANVAS.width / 2,
      );
      expect(result.current.isFollowing).toBe(false);
    });

    it("lets go immediately when the user already has the camera", () => {
      const { result, instance } = setup(allNodes, WORKING_ZOOM);

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      frames(100);
      act(() => {
        result.current.onViewportInteraction(new MouseEvent("mousedown"));
      });
      const taken = instance.current;

      act(() => {
        result.current.camera.onRunSettled();
      });
      settle();

      expect(result.current.isFollowing).toBe(false);
      expect(instance.current).toEqual(taken);
    });

    it("does not carry anything into the next run", () => {
      const { result, instance } = setup(allNodes, WORKING_ZOOM);

      act(() => {
        result.current.camera.onRunStart(["far"]);
      });
      settle();
      act(() => {
        result.current.camera.onRunSettled();
      });
      settle();

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();

      expect(Math.abs(offsetPx(instance, centreX(start)))).toBeLessThan(
        CANVAS.width / 2,
      );
      expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);
    });
  });

  /**
   * A run whose whole event stream lands inside one blink.
   *
   * The choreography paces events for the eye, but a workflow of local tools can
   * finish before the camera has moved a screen. Every node the run touched is
   * then inside the attention window at once, so an aim built from "everything
   * still fading" is the whole row — 4,200 px of it — and the zoom pulls back to
   * fit it. Nothing on the canvas is readable for the rest of the run.
   */
  describe("a run that finishes in a blink", () => {
    const COUNT = 30;
    const nodes = Array.from({ length: COUNT }, (_, index) =>
      makeNode(`n${index}`, index * PITCH),
    );
    const edges = Array.from({ length: COUNT - 1 }, (_, index) =>
      link(`n${index}`, `n${index + 1}`),
    );

    it("never pulls back to frame the row, and rests on the last node", () => {
      const { result, instance } = setup(nodes, WORKING_ZOOM, edges);

      act(() => {
        result.current.camera.onRunStart(["n0"]);
      });
      // Thirty nodes, start and finish, inside a quarter of a second of the run.
      for (let index = 1; index < COUNT; index += 1) {
        act(() => {
          result.current.camera.onNodeShown(`n${index}`, "running");
          result.current.camera.onNodeShown(`n${index}`, "success");
        });
        frames(8);
      }
      act(() => {
        result.current.camera.onRunSettled();
      });
      // Composing the closing shot is a bounded move: still gliding well into it,
      // and on the mark within the deadline the model promises.
      frames(400);
      expect(result.current.isFollowing).toBe(true);
      frames(1200);
      expect(result.current.isFollowing).toBe(false);

      // The bug was reaching fit-view over the row. The camera may not go
      // further out than the zoom a node can be read at, at any point.
      expect(Math.min(...zoomsSeen(instance))).toBeGreaterThanOrEqual(
        MIN_READABLE_ZOOM - 0.001,
      );
      expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);

      // Where the run finished, not where it started: the last node is put one
      // margin inside the right edge of the free area, so the frame is filled
      // with the nodes leading up to it and no wide empty band is left past the
      // end of the run.
      const last = nodes[COUNT - 1]!;
      const first = nodes[0]!;
      const gap = rightGapPx(instance, last);
      // A pixel more slack than the snap: the last frames' zoom changes are too
      // small to be written, which this far along the row is a couple of pixels.
      expect(gap).toBeGreaterThanOrEqual(WHOLE_VIEW_SIDE_MARGIN_PX - 3);
      expect(gap).toBeLessThanOrEqual(WHOLE_VIEW_SIDE_MARGIN_PX + 2);
      // Within one node width of the free area's right edge, and the start of the
      // row is off screen — the whole difference from the overview.
      expect(gap).toBeLessThan(NODE.width);
      expect(Math.abs(offsetPx(instance, centreX(first)))).toBeGreaterThan(
        CANVAS.width / 2,
      );
      expect(result.current.isFollowing).toBe(false);
    });
  });

  /**
   * A fan-out, which is the graph shape the camera has to keep watchable.
   *
   * The camera follows one branch at a time (`runFronts`), so "keeps both in
   * view" can only mean geometry: the sibling starts on the same rank and one
   * row away, and at the readable floor it is still inside the frame. A floor
   * tight enough to hide it would make every fan-out a mystery.
   */
  describe("a fan-out whose branches are both live", () => {
    const ROW_PITCH = 460;
    const top = makeNode("top", PITCH, 0);
    const bottom = makeNode("bottom", PITCH, ROW_PITCH);
    const branchNodes = [start, top, bottom, beyond];
    const branchEdges = [link("start", "top"), link("start", "bottom")];

    it("keeps the branch it is not following in view above the floor", () => {
      const { result, instance } = setup(
        branchNodes,
        WORKING_ZOOM,
        branchEdges,
      );

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.camera.onNodeShown("top", "running");
        result.current.camera.onNodeShown("bottom", "running");
      });
      settle();

      expect(instance.current.zoom).toBeGreaterThanOrEqual(MIN_READABLE_ZOOM);
      for (const node of [top, bottom]) {
        expect(Math.abs(offsetPx(instance, centreX(node)))).toBeLessThan(
          CANVAS.width / 2,
        );
        expect(
          Math.abs(verticalOffsetPx(instance, centreY(node))),
        ).toBeLessThan(freeHalfHeightPx);
      }
    });
  });

  /**
   * The closing shot: where the camera comes to rest when the run is over.
   *
   * The follow aim leads — it puts the subject left of centre so the canvas the
   * run is heading into is in view. At the end there is nothing ahead, and the
   * same lead left the right of the frame empty past the last node, so the
   * closing composition right-aligns it instead (unless the whole graph fits).
   */
  describe("the closing shot", () => {
    it("centres a result that still has steps after it", () => {
      // The run stops on `mid`, which has a successor: the steps that did not run
      // stay visible on its right, so the shot is centred on it rather than pushed
      // to the edge of the frame.
      const mid = makeNode("mid", PITCH * 10);
      const next = makeNode("next", PITCH * 11);
      const faraway = makeNode("after", PITCH * 30);
      const graphNodes = [start, mid, next, faraway];
      const graphEdges = [
        link("start", "mid"),
        link("mid", "next"),
        link("next", "after"),
      ];
      const { result, instance } = setup(
        graphNodes,
        WORKING_ZOOM,
        graphEdges,
      );

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.camera.onNodeShown("mid", "running");
      });
      settle();
      act(() => {
        result.current.camera.onNodeShown("mid", "success");
        result.current.camera.onRunSettled();
      });
      frames(1600);

      expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);
      // On the mark, and the step that never ran is on screen to its right.
      expect(Math.abs(offsetPx(instance, centreX(mid)))).toBeLessThan(2);
      expect(offsetPx(instance, centreX(next))).toBeGreaterThan(0);
      expect(Math.abs(offsetPx(instance, centreX(next)))).toBeLessThan(
        CANVAS.width / 2,
      );
    });

    it("anchors on the right-most of the sinks that finish together", () => {
      // `end` is to the right of `restock` but reports first, so anchoring on the
      // newest result would push the workflow's End off the right of the frame.
      const restock = makeNode("restock", PITCH * 10);
      const end = { ...makeNode("end", PITCH * 11), type: "end" };
      const faraway = makeNode("after", PITCH * 30);
      const graphNodes = [start, restock, end, faraway];
      const graphEdges = [link("start", "restock"), link("start", "end")];
      const { result, instance } = setup(
        graphNodes,
        WORKING_ZOOM,
        graphEdges,
      );

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.camera.onNodeShown("end", "running");
        result.current.camera.onNodeShown("end", "success");
        result.current.camera.onNodeShown("restock", "running");
        result.current.camera.onNodeShown("restock", "success");
        result.current.camera.onRunSettled();
      });
      frames(1600);

      const gap = rightGapPx(instance, end);
      expect(gap).toBeGreaterThanOrEqual(FOLLOW_PADDING_PX - 2);
      expect(gap).toBeLessThanOrEqual(FOLLOW_PADDING_PX + 2);
      for (const sink of [restock, end]) {
        expect(Math.abs(offsetPx(instance, centreX(sink)))).toBeLessThan(
          CANVAS.width / 2,
        );
      }
    });

    it("prefers the workflow's End when the last sinks cannot share the frame", () => {
      const end = { ...makeNode("end", PITCH * 10), type: "end" };
      const restock = makeNode("restock", PITCH * 24);
      const faraway = makeNode("after", PITCH * 30);
      const graphNodes = [start, end, restock, faraway];
      const graphEdges = [link("start", "end"), link("start", "restock")];
      const { result, instance } = setup(
        graphNodes,
        WORKING_ZOOM,
        graphEdges,
      );

      act(() => {
        result.current.camera.onRunStart(["start"]);
      });
      settle();
      act(() => {
        result.current.camera.onNodeShown("end", "running");
        result.current.camera.onNodeShown("end", "success");
        result.current.camera.onNodeShown("restock", "running");
        result.current.camera.onNodeShown("restock", "success");
        result.current.camera.onRunSettled();
      });
      frames(1600);

      // The End is framed; the branch end further right does not fit and goes.
      expect(rightGapPx(instance, end)).toBeLessThanOrEqual(
        FOLLOW_PADDING_PX + 2,
      );
      expect(offsetPx(instance, centreX(restock))).toBeGreaterThan(
        CANVAS.width / 2,
      );
    });
  });

  /**
   * The aim's history, at the size the design says it is.
   *
   * A front that has just been joined and moved on carries a branch that ran on
   * another row. That branch is the *second* newest result — exactly the one an
   * off-by-one in `liveEdge` would keep — and it is thousands of pixels away, so
   * keeping it is not a subtle bias: the focus grows until the zoom pulls back to
   * the floor and the row being watched stops being readable.
   */
  describe("the aim's history", () => {
    const entry = makeNode("entry", PITCH * 10, 0);
    const join = makeNode("join", PITCH * 11, 0);
    const afterOne = makeNode("afterOne", PITCH * 12, 0);
    const afterTwo = makeNode("afterTwo", PITCH * 13, 0);
    /** The branch that ran on another row and joined the watched one. */
    const otherRow = makeNode("otherRow", PITCH * 10, 2000);
    const before = makeNode("before", 0, -2000);
    const graphNodes = [entry, join, afterOne, afterTwo, otherRow, before, beyond];
    const graphEdges = [
      link("entry", "join"),
      link("entry", "otherRow"),
      link("otherRow", "join"),
      link("join", "afterOne"),
      link("afterOne", "afterTwo"),
    ];

    it("keeps the two running nodes and one result, not the older branch", () => {
      const { result, instance } = setup(
        graphNodes,
        WORKING_ZOOM,
        graphEdges,
      );

      startClose(result, "entry");
      settle();
      act(() => {
        result.current.camera.onNodeShown("otherRow", "running");
      });
      settle();
      // The other row finishes and its join lands in the same beat, folding that
      // branch into the watched one. Held only for this beat: the aim is briefly
      // the join plus the branch that just finished, which is what a handoff
      // looks like, and it is not long enough to commit to a wider view.
      act(() => {
        result.current.camera.onNodeShown("otherRow", "success");
        result.current.camera.onNodeShown("join", "running");
      });
      frames(80);
      // The run moves on to two nodes at once. Three results are behind them:
      // the join, which is beside them, and the other row and the entry, which
      // are not.
      act(() => {
        result.current.camera.onNodeShown("join", "success");
        result.current.camera.onNodeShown("afterOne", "running");
        result.current.camera.onNodeShown("afterTwo", "running");
      });
      settle();

      // The one result the aim is allowed keeps the shot tight: the two live
      // nodes and the join are a screenful already, so the working zoom survives.
      expect(instance.current.zoom).toBeCloseTo(WORKING_ZOOM, 2);
      // And the aim is among them, not out over the row that finished earlier.
      const at = looking(instance);
      expect(at.x).toBeGreaterThan(centreX(join) - 200);
      expect(at.x).toBeLessThan(centreX(afterTwo) + 200);
      expect(Math.abs(verticalOffsetPx(instance, centreY(join)))).toBeLessThan(
        200,
      );
    });
  });

  it("ignores a node that is not on this canvas", () => {
    const { result, instance } = setup([start, beyond], WORKING_ZOOM);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();
    instance.setViewport.mockClear();

    act(() => {
      result.current.camera.onNodeShown("from-a-sub-workflow", "running");
    });
    settle();

    expect(instance.setViewport).not.toHaveBeenCalled();
  });

  it("waits rather than giving up when the canvas has no size yet", () => {
    const instance = makeInstance();
    const { result } = renderHook(() =>
      useRunCamera({
        instanceRef: { current: instance },
        nodesRef: { current: allNodes },
        edgesRef: { current: allEdges },
        containerRef: {
          current: {
            getBoundingClientRect: () => ({ width: 0, height: 0 }) as DOMRect,
          } as HTMLElement,
        },
      }),
    );

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    settle();

    expect(instance.setViewport).not.toHaveBeenCalled();
    expect(result.current.isFollowing).toBe(true);
  });
});

describe("a workflow that reads whole", () => {
  const ids = ["start", "near", "mid", "last"];
  const chain = () => ids.map((id, index) => makeNode(id, index * PITCH));
  const edges = ids.slice(1).map((id, index) => link(ids[index]!, id));

  /** Every step runs and finishes, the last one as a failure. */
  function playRun(camera: ReturnType<typeof useRunCamera>["camera"]) {
    for (const id of ids.slice(1)) {
      act(() => camera.onNodeShown(id, "running"));
      frames(200);
      act(() => camera.onNodeShown(id, id === "last" ? "error" : "success"));
    }
    act(() => camera.onRunSettled());
  }

  it("eases to the whole view once, and holds it to the end of the run", () => {
    const { result, instance } = setup(chain(), OVERVIEW_ZOOM, edges);

    act(() => result.current.camera.onRunStart(["start"]));
    // Steps report while the opening move is still under way.
    act(() => result.current.camera.onNodeShown("near", "running"));
    frames(300);
    act(() => result.current.camera.onNodeShown("near", "success"));
    settle();

    const whole = instance.current;
    expect(whole.zoom).toBeGreaterThan(MIN_READABLE_ZOOM);
    expect(result.current.isCameraMoving).toBe(false);
    instance.setViewport.mockClear();
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");

    playRun(result.current.camera);
    settle();

    expect(instance.setViewport).not.toHaveBeenCalled();
    expect(raf).not.toHaveBeenCalled();
    expect(instance.current).toEqual(whole);
    expect(result.current.isFollowing).toBe(false);
  });

  it("does not move at all when every step is already in view", () => {
    const { result, instance } = setup(chain(), 0.4, edges);
    instance.setViewport({ x: 100, y: 400, zoom: 0.4 });
    instance.setViewport.mockClear();

    act(() => result.current.camera.onRunStart(["start"]));
    frames(100);
    playRun(result.current.camera);
    settle();

    expect(instance.setViewport).not.toHaveBeenCalled();
  });

  it("goes back to the whole view on resume, and never moves a locked canvas", () => {
    const instance = makeInstance();
    const lockedRef = { current: true };
    const container = {
      getBoundingClientRect: () => CANVAS as DOMRect,
    } as HTMLElement;
    const { result } = renderHook(() =>
      useRunCamera({
        instanceRef: { current: instance },
        nodesRef: { current: chain() },
        edgesRef: { current: edges },
        containerRef: { current: container },
        lockedRef,
      }),
    );

    act(() => result.current.camera.onRunStart(["start"]));
    settle();
    expect(instance.setViewport).not.toHaveBeenCalled();

    act(() => result.current.resume());
    settle();

    expect(instance.current.zoom).toBeGreaterThan(MIN_READABLE_ZOOM);
    expect(result.current.isCameraMoving).toBe(false);
  });

  it("follows once the graph outgrows the view, after it stops changing", () => {
    const nodes = chain();
    const { result, instance, rerender } = setup(nodes, OVERVIEW_ZOOM, edges);
    act(() => result.current.camera.onRunStart(["start"]));
    settle();
    const whole = instance.current;
    instance.setViewport.mockClear();

    nodes.push(beyond);
    rerender();
    frames(100);
    expect(instance.setViewport).not.toHaveBeenCalled();
    frames(200);
    act(() => result.current.camera.onNodeShown("beyond", "running"));
    settle();

    expect(instance.current.x).not.toBeCloseTo(whole.x, 0);
    expect(instance.current.zoom).toBeCloseTo(MIN_READABLE_ZOOM, 2);
  });
});

function setupMutable() {
  const size = { width: CANVAS.width, height: CANVAS.height };
  const instance = makeInstance();
  const container = {
    getBoundingClientRect: () =>
      ({ width: size.width, height: size.height }) as DOMRect,
  } as HTMLElement;
  const rendered = renderHook(() =>
    useRunCamera({
      instanceRef: { current: instance },
      nodesRef: { current: allNodes },
      edgesRef: { current: allEdges },
      containerRef: { current: container },
    }),
  );
  return { ...rendered, instance, size };
}

describe("while another page covers the canvas", () => {
  it("stops asking for frames and timers during a live run", () => {
    const { result } = setup();
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");

    act(() => {
      result.current.camera.onRunStart(["start"]);
      result.current.camera.onNodeShown("near", "running");
    });
    frames(100);
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });
    raf.mockClear();
    frames(5000);

    expect(raf).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(result.current.isFollowing).toBe(true);
    expect(result.current.isCameraMoving).toBe(false);
  });

  it("resumes following a still-live run on return", () => {
    const { result, instance } = setup();

    act(() => {
      result.current.camera.onRunStart(["start"]);
      result.current.camera.onNodeShown("near", "running");
    });
    frames(100);
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });
    frames(5000);
    instance.setViewport.mockClear();

    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: false });
    });
    act(() => {
      result.current.camera.onNodeShown("mid", "running");
    });
    frames(500);

    expect(instance.setViewport).toHaveBeenCalled();
    expect(result.current.isFollowing).toBe(true);
    expect(result.current.isSuspended).toBe(false);
  });

  it("releases a run that settles while covered", () => {
    const { result, instance } = setup();

    act(() => {
      result.current.camera.onRunStart(["start"]);
      result.current.camera.onNodeShown("near", "running");
    });
    frames(100);
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });
    raf.mockClear();
    act(() => {
      result.current.camera.onRunSettled();
    });

    expect(result.current.isFollowing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    frames(5000);
    expect(raf).not.toHaveBeenCalled();

    instance.setViewport.mockClear();
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: false });
    });
    frames(500);
    expect(raf).not.toHaveBeenCalled();
    expect(instance.setViewport).not.toHaveBeenCalled();
  });

  it("releases a closing move in flight when covered", () => {
    const { result } = setup();

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(100);
    act(() => {
      result.current.camera.onRunSettled();
    });
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });

    expect(result.current.isFollowing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a pending handoff timer", () => {
    // Two live branches: the one not followed keeps the handoff deadline alive.
    const top = makeNode("top", PITCH);
    const bottom = makeNode("bottom", PITCH, 460);
    const { result } = setup(
      [start, top, bottom, beyond],
      WORKING_ZOOM,
      [link("start", "top"), link("start", "bottom")],
    );

    act(() => {
      result.current.camera.onRunStart(["start"]);
      result.current.camera.onNodeShown("top", "running");
      result.current.camera.onNodeShown("bottom", "running");
    });
    frames(1200);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits out a measured canvas that collapses to zero height", () => {
    const { result, instance, size } = setupMutable();

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(100);

    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    size.height = 0;
    frames(32);
    expect(raf).not.toHaveBeenCalled();
    raf.mockClear();
    frames(5000);
    // one frame per 500 ms recheck
    expect(raf.mock.calls.length).toBeLessThanOrEqual(11);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);

    instance.setViewport.mockClear();
    size.height = CANVAS.height;
    frames(600);
    expect(instance.setViewport).toHaveBeenCalled();
  });

  it("releases a run that settles while the canvas is collapsed", () => {
    const { result, size } = setupMutable();

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(100);
    size.height = 0;
    frames(32);
    act(() => {
      result.current.camera.onRunSettled();
    });
    frames(32);
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    frames(5000);

    expect(result.current.isFollowing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(raf).not.toHaveBeenCalled();
  });

  it("leaves no timers when unmounted", () => {
    const covered = setup();
    act(() => {
      covered.result.current.camera.onRunStart(["start"]);
    });
    frames(16);
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });
    covered.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const uncovered = setup();
    act(() => {
      uncovered.result.current.camera.onRunStart(["start"]);
    });
    frames(16);
    expect(uncovered.result.current.isFollowing).toBe(true);
    uncovered.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("survives repeated navigation with at most one frame outstanding", () => {
    const { result } = setup();
    act(() => {
      result.current.camera.onRunStart(["start"]);
    });

    for (let visit = 0; visit < 5; visit += 1) {
      act(() => {
        useCanvasSurfaceStore.setState({ isCovered: true });
      });
      frames(200);
      act(() => {
        useCanvasSurfaceStore.setState({ isCovered: false });
      });
      frames(50);
    }

    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
    settle();
    act(() => {
      result.current.camera.onRunSettled();
    });
    settle();
    expect(result.current.isFollowing).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still retries every frame on an initial-mount zero size", () => {
    const { result, instance, size } = setupMutable();
    size.width = 0;
    size.height = 0;
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(160);

    expect(raf.mock.calls.length).toBeGreaterThan(3);
    expect(instance.setViewport).not.toHaveBeenCalled();

    size.width = CANVAS.width;
    size.height = CANVAS.height;
    frames(200);
    expect(instance.setViewport).toHaveBeenCalled();
  });

  it("starts without frames when a run begins while covered", () => {
    const { result, instance } = setup();
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(1000);

    expect(raf).not.toHaveBeenCalled();
    expect(result.current.isFollowing).toBe(true);

    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: false });
    });
    frames(200);
    expect(instance.setViewport).toHaveBeenCalled();
  });

  it("keeps user suspension across a cover", () => {
    const { result, instance } = setup();

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });
    frames(100);
    act(() => {
      result.current.suspend();
    });
    instance.setViewport.mockClear();
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: true });
    });
    act(() => {
      useCanvasSurfaceStore.setState({ isCovered: false });
    });
    frames(500);

    expect(result.current.isSuspended).toBe(true);
    expect(instance.setViewport).not.toHaveBeenCalled();
  });
});

/**
 * The workload that broke both previous cameras, at its real shape.
 *
 * Not a synthetic single advancing front — that is exactly the probe that
 * certified the strobing model as fixed. This is the measured shape of the user's
 * workflow: 130 nodes as three long rows that execute concurrently and are tens of
 * columns apart at any instant, one join at the end, and an event landing every
 * hundred milliseconds or so.
 *
 * The reference measurement to beat, taken by frame-differencing a 63-second screen
 * recording of the previous build: 174 discrete camera events, 171 of them
 * single-frame teleports, 86% of frames pixel-identical, 0 zoom changes. Which is
 * to say the camera never panned at all — it cut 2.8 times a second for a minute.
 */
describe("three concurrent branches, tens of columns apart", () => {
  const PER_ROW = 60;
  const ROW_PITCH = 460;
  const DWELL_MS = 200;
  const FRAME_MS = 16;

  /**
   * A row per distinct pace, which is the part that matters.
   *
   * Rows advancing at the same rate stay column-aligned, and a camera alternating
   * between aligned branches barely moves — a workload like that would certify the
   * strobing model as fixed. Real branches call different endpoints, so they diverge:
   * by the end of this run they are more than twenty columns apart, which is the
   * "very different columns at the same moment" the recording showed and the input
   * that made the aim teleport.
   */
  const ROWS = [
    { id: "a", beat: 520 },
    { id: "b", beat: 680 },
    { id: "c", beat: 940 },
  ];

  function buildGraph() {
    const nodes: Node[] = [makeNode("start", 0, ROW_PITCH)];
    const edges: Edge[] = [];

    ROWS.forEach((row, index) => {
      edges.push(link("start", `${row.id}0`));
      for (let step = 0; step < PER_ROW; step += 1) {
        nodes.push(
          makeNode(`${row.id}${step}`, (step + 1) * PITCH, index * ROW_PITCH),
        );
        if (step > 0) {
          edges.push(link(`${row.id}${step - 1}`, `${row.id}${step}`));
        }
      }
      edges.push(link(`${row.id}${PER_ROW - 1}`, "join"));
    });

    nodes.push(makeNode("join", (PER_ROW + 2) * PITCH, ROW_PITCH));
    return { nodes, edges };
  }

  /** Every paced release the choreography would make, in order. */
  function schedule() {
    const events: { at: number; nodeId: string; status: string }[] = [];
    let lastFinish = 0;

    ROWS.forEach((row, index) => {
      for (let step = 0; step < PER_ROW; step += 1) {
        // Offset against each other as well, so consecutive events come from
        // different branches rather than arriving in tidy rounds.
        const lit = index * 90 + row.beat * step;
        events.push({ at: lit, nodeId: `${row.id}${step}`, status: "running" });
        events.push({
          at: lit + DWELL_MS,
          nodeId: `${row.id}${step}`,
          status: "success",
        });
        lastFinish = Math.max(lastFinish, lit + DWELL_MS);
      }
    });

    // The join fires once every row has landed, which is the moment the camera is
    // meant to have been parked waiting for the last of them.
    events.push({ at: lastFinish + 700, nodeId: "join", status: "running" });
    events.push({
      at: lastFinish + 700 + DWELL_MS,
      nodeId: "join",
      status: "success",
    });

    return events.sort((a, b) => a.at - b.at);
  }

  type Event = { at: number; nodeId: string; status: string };

  /** Everything due by `now`, and where the stream has got to. */
  function drain(
    events: readonly Event[],
    from: number,
    now: number,
  ): { due: Event[]; next: number } {
    const due: Event[] = [];
    let next = from;

    for (let event = events[next]; event && event.at <= now; event = events[next]) {
      due.push(event);
      next += 1;
    }

    return { due, next };
  }

  /** What the run of frames is being measured for. */
  interface Meter {
    biggestStepPx: number;
    movingFrames: number;
    verticalReversals: number;
    heading: number;
  }

  function measureFrame(
    meter: Meter,
    previous: { x: number; y: number; zoom: number },
    at: { x: number; y: number; zoom: number },
  ): void {
    const stepPx = Math.hypot(at.x - previous.x, at.y - previous.y) * at.zoom;
    meter.biggestStepPx = Math.max(meter.biggestStepPx, stepPx);
    if (stepPx > 0.5) meter.movingFrames += 1;

    // A noise floor, so the last sub-pixel of an ease-out is not counted as the
    // camera changing its mind.
    const way = Math.sign(at.y - previous.y);
    // In screen pixels: snapping the transform to the pixel grid wobbles the
    // centre by more flow units the further out the camera is.
    if (Math.abs(at.y - previous.y) * at.zoom <= 1 || way === 0) return;

    if (meter.heading !== 0 && way !== meter.heading) {
      meter.verticalReversals += 1;
    }
    meter.heading = way;
  }

  /**
   * The row the camera is following, or -1 while that is unanswerable.
   *
   * The branch the camera is following is the one whose live front it can see.
   * Early in the run the rows have not diverged yet and several are in frame at
   * once, so the answer is genuinely nobody's: the caller carries the previous
   * one forward rather than flipping a coin and counting the flip as a handoff.
   */
  function rowInFrame(now: number, at: { x: number; zoom: number }): number {
    const visible = ROWS.flatMap((row, index) => {
      const step = Math.min(PER_ROW - 1, Math.floor(now / row.beat));
      const frontX = (step + 1) * PITCH + 140;
      return Math.abs((frontX - at.x) * at.zoom) < CANVAS.width / 2
        ? [index]
        : [];
    });

    return visible.length === 1 ? visible[0]! : -1;
  }

  function run() {
    const { nodes, edges } = buildGraph();
    const { result, instance } = setup(nodes, WORKING_ZOOM, edges);
    const events = schedule();
    const screen = screenDiagonalPx(cameraBox);

    act(() => {
      result.current.camera.onRunStart(["start"]);
    });

    let next = 0;
    let previous = looking(instance);
    const meter: Meter = {
      biggestStepPx: 0,
      movingFrames: 0,
      verticalReversals: 0,
      heading: 0,
    };
    const zooms: number[] = [];
    /** Which row the camera was following, per frame. Rows diverge in column, so
     * the camera's own x is what says which branch it has committed to. */
    const followed: number[] = [];
    const last = events[events.length - 1];
    const finish = (last ? last.at : 0) + 4000;

    for (let now = 0; now <= finish; now += FRAME_MS) {
      const drained = drain(events, next, now);
      next = drained.next;
      act(() => {
        for (const event of drained.due) {
          result.current.camera.onNodeShown(event.nodeId, event.status);
        }
      });
      frames(FRAME_MS);

      const at = looking(instance);
      measureFrame(meter, previous, at);

      const row = rowInFrame(now, at);
      followed.push(row === -1 ? (followed[followed.length - 1] ?? -1) : row);

      zooms.push(at.zoom);
      previous = at;
    }

    act(() => {
      result.current.camera.onRunSettled();
    });
    settle();

    return {
      seconds: finish / 1000,
      biggestStepPx: meter.biggestStepPx,
      ceilingPx: (CROSS_PAN_SCREENS_PER_S * screen * FRAME_MS) / 1000,
      verticalReversals: meter.verticalReversals,
      movingFrames: meter.movingFrames,
      totalFrames: Math.floor(finish / FRAME_MS) + 1,
      followed,
      zooms,
    };
  }

  it("never cuts, at any point in the whole run", () => {
    // The headline regression. Every frame's displacement has to be one a camera
    // move could plausibly produce, which is what "171 single-frame teleports" was
    // not.
    const measured = run();
    expect(measured.biggestStepPx).toBeLessThanOrEqual(measured.ceilingPx + 1);
  });

  it("does not hunt up and down", () => {
    // 133 vertical direction reversals in 63 seconds is what one shared engage
    // latch produced: X was permanently engaged on a left-to-right run, so Y was
    // too, and every wobble in the branch's vertical spread got chased.
    const measured = run();
    expect(measured.verticalReversals / measured.seconds).toBeLessThan(0.5);
  });

  it("watches every branch, one at a time", () => {
    // The behaviour asked for, and the assertion that would have caught the old
    // model outright: commit to a branch, follow it, and change branch only when it
    // has nothing left to show. Rows here run at different paces and so end at
    // different times, which is what creates the handoffs.
    const measured = run();
    const held = [0, 1, 2].map(
      (row) => measured.followed.filter((seen) => seen === row).length,
    );

    // Every branch gets a real turn alone in frame, not a glance. (The rest of the
    // run is the opening stretch, where the rows have not yet diverged enough for
    // the question to have an answer.)
    for (const frames of held) {
      expect(frames / measured.totalFrames).toBeGreaterThan(0.1);
    }

    // And it settles on one at a time. A branch has to hold the camera for half a
    // second to count as a change, so a frame of ambiguity where two rows are
    // level is not a handoff — but 174 of them in a minute could never pass this.
    const debounce = Math.round(500 / FRAME_MS);
    let handoffs = 0;
    let current = -1;
    for (let at = 0; at + debounce < measured.followed.length; at += 1) {
      const candidate = measured.followed[at];
      if (candidate === undefined || candidate === current) continue;
      const settled = measured.followed
        .slice(at, at + debounce)
        .every((seen) => seen === candidate);
      if (!settled) continue;

      // The run resolving from "several branches in frame" to one is not a handoff
      // — the camera did not move, the branches did.
      if (current !== -1 && candidate !== -1) handoffs += 1;
      current = candidate;
    }

    // One per branch that ends, and no more. The model this replaced changed where
    // it was looking 174 times in 63 seconds.
    expect(handoffs).toBeGreaterThan(0);
    expect(handoffs).toBeLessThanOrEqual(3);
  });

  it("keeps the run readable, and pulls back only to travel", () => {
    const measured = run();
    // The opening step back is not travel, and ends a hair either side of the
    // floor, so "readable" allows for that.
    const readable = measured.zooms.filter(
      (zoom) => zoom >= MIN_READABLE_ZOOM * 0.99,
    );

    // The working zoom is never allowed below `MIN_READABLE_ZOOM` and never rises
    // within a run, so time spent under that floor is exactly the crane moves and
    // nothing else — which makes this an exact count rather than a heuristic one.
    expect(readable.length / measured.zooms.length).toBeGreaterThan(0.85);
    expect(Math.max(...measured.zooms)).toBeLessThanOrEqual(
      WORKING_ZOOM + 1e-6,
    );

    let craneMoves = 0;
    let travelling = false;
    for (const zoom of measured.zooms) {
      if (!travelling && zoom < MIN_READABLE_ZOOM * 0.98) {
        travelling = true;
        craneMoves += 1;
      } else if (travelling && zoom >= MIN_READABLE_ZOOM * 0.99) {
        travelling = false;
      }
    }

    // One per branch handoff, and no more: the camera commits to a branch and stays
    // there. The model this replaced changed where it was looking 174 times.
    expect(craneMoves).toBeGreaterThan(0);
    expect(craneMoves).toBeLessThanOrEqual(4);
  });

  it("actually moves — it is following the run, not ignoring it", () => {
    // The counterweight to every assertion above, which a camera that never moved
    // would also pass. 86% of frames were pixel-identical before, because the whole
    // motion budget went into cuts.
    const measured = run();
    expect(measured.movingFrames / measured.totalFrames).toBeGreaterThan(0.3);
  });
});
