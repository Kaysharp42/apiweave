import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import type { Edge, Node, Rect, Viewport } from "@xyflow/react";
import {
  CanvasToolbarBand,
  canvasActionsBottom,
} from "../constants/CanvasChrome";
import { NODE_FALLBACK_HEIGHT, NODE_FALLBACK_WIDTH } from "../utils/autoLayout";
import { nodeBounds } from "../utils/nodeBounds";
import { isTerminalStatus } from "../utils/runChoreography";
import {
  adoptCamera,
  attentionFocus,
  attentionRadius,
  closingMotion,
  easeCamera,
  followZoomFor,
  holdCamera,
  isAtRest,
  isWholeViewReadable,
  keepOnGraph,
  lookingAt,
  planCrossing,
  planRunFraming,
  restingFraming,
  snapTransform,
  stepCamera,
  transformOf,
  ATTENTION_POINTS_MAX,
  ATTENTION_WINDOW_MS,
  COMFORT_ZOOM,
} from "../utils/runCamera";
import {
  chooseSubject,
  createFronts,
  frontsSettled,
  liveFront,
  nextHandoffAt,
  noteNode,
} from "../utils/runFronts";
import type { AttentionPoint } from "../types/AttentionPoint";
import type { CameraFocus } from "../types/CameraFocus";
import type { CameraFraming } from "../types/CameraFraming";
import type { CameraMotion } from "../types/CameraMotion";
import type { CameraViewport } from "../types/CameraViewport";
import type { ClosingMove } from "../types/ClosingMove";
import type { RunCameraHandle } from "../types/RunCameraHandle";
import type { RunFrontsState } from "../types/RunFrontsState";
import type { SeenRunNode } from "../types/SeenRunNode";
import useCanvasSurfaceStore from "../stores/CanvasSurfaceStore";

/** The slice of the ReactFlow instance the camera drives. Narrow on purpose:
 * the canvas captures the instance through `onInit`, and this says exactly what
 * is asked of it. `setViewport` rather than `setCenter` because the camera runs
 * its own animation — it wants the transform applied, not animated to. */
interface RunCameraInstance {
  setViewport: (viewport: Viewport) => void;
  getViewport: () => Viewport;
}

interface UseRunCameraParams {
  instanceRef: MutableRefObject<RunCameraInstance | null>;
  /** Live canvas nodes, as a ref: the camera reads positions on its own frames,
   * and must not be rebuilt every time a node repaints. */
  nodesRef: MutableRefObject<Node[]>;
  /** Live canvas edges, as a ref. The camera needs the topology to know where one
   * branch ends and the next begins, and which branch a waiting join is waiting
   * for — see `runFronts`. Read once per run, not per frame. */
  edgesRef: MutableRefObject<Edge[]>;
  /** The element the flow is drawn in — measured for its on-screen size. */
  containerRef: RefObject<HTMLElement | null>;
  /**
   * The canvas camera lock, as a ref. The camera writes `setViewport` directly
   * and so bypasses `panOnDrag` entirely — a locked canvas would still be
   * dragged around by a run unless the lock is honoured here. A run started
   * under the lock therefore begins already suspended: the follow pill appears
   * and following is one click away, rather than the lock being silently
   * overruled by the next run.
   */
  lockedRef?: MutableRefObject<boolean>;
  /**
   * Whether the minimap is showing. The camera keeps its framing clear of the
   * tallest corner fixture, so hiding the map frees the bottom band instead of
   * leaving the camera aiming above empty space.
   */
  minimapVisible?: boolean;
}

interface UseRunCameraResult {
  camera: RunCameraHandle;
  /** A run is being followed — whether or not the user has taken over. */
  isFollowing: boolean;
  /** The user moved the camera mid-run; following is paused until resumed. */
  isSuspended: boolean;
  /**
   * The camera is mid-motion right now, rather than waiting for the run.
   *
   * True from the first frame of a correction or crossing to the frame it comes
   * to rest — so it flips rarely, at the edges of a burst of motion, and is
   * cheap to render from. It exists for the parts of the canvas that should not
   * be repainting sixty times a second while the camera is (the minimap): they
   * freeze on this, and catch up when it goes quiet.
   */
  isCameraMoving: boolean;
  suspend: () => void;
  resume: () => void;
  /** For ReactFlow's `onMoveStart`. */
  onViewportInteraction: (event: MouseEvent | TouchEvent | null) => void;
}

/** Shortest wake the handoff timer will bother setting; below this the deadline
 * has effectively already passed. */
const MIN_WAKE_MS = 16;

/** How often a canvas that was measured and then collapsed (a zero-height resize
 * that is not a cover) is looked at again. A timer, not frames: nothing is
 * visible, so nothing is owed a frame. */
const COLLAPSED_RECHECK_MS = 500;

/** How long the canvas and the graph have to stop changing before a run's way of
 * being watched is chosen again: a resize is many frames, and one decision. */
const REPLAN_SETTLE_MS = 250;

/** A run watched from one place. A null mark is a view that needed no move. */
interface StillShot {
  readonly mark: CameraFraming | null;
}

/** What the choice between watching and following depends on. */
function layoutKey(box: CameraViewport, nodes: readonly Node[]): string {
  const { x, y, width, height } = nodeBounds(nodes);
  return [box.width, box.height, box.insetBottom, x, y, width, height]
    .map(Math.round)
    .join(" ");
}

/** Why the next frame is choosing how to watch the run. */
type ChoiceReason = "start" | "resume" | "replan";

/**
 * Watch from one place, or follow. `recentre` is the user asking to be taken
 * back, which earns the whole view even if everything is on screen already — as
 * does a camera still moving, which would otherwise stop dead where it happens
 * to be.
 */
function chooseStill(
  nodes: readonly Node[],
  box: CameraViewport,
  live: Viewport,
  motion: CameraMotion,
  recentre: boolean,
): StillShot | null {
  const bounds = nodeBounds(nodes);
  const moving = motion.vx !== 0 || motion.vy !== 0 || motion.vZoom !== 0;
  if (!recentre && !moving && isWholeViewReadable(bounds, live, box)) {
    return { mark: null };
  }

  const plan = planRunFraming(bounds, box);
  return plan.still ? { mark: plan.framing } : null;
}

/** Cameras are motion, and motion is the thing a reduced-motion preference is
 * about — but refusing to move at all would hide the run rather than calm it.
 * The compromise is a cut instead of a glide, read per frame so a preference
 * changed mid-session is honoured. */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Whether this transform is one of the ones the camera put there. Tolerances,
 * not equality: the value is read back after a round trip through d3. */
function wasWrittenHere(live: Viewport, written: readonly Viewport[]): boolean {
  return written.some(
    (mine) =>
      Math.abs(live.x - mine.x) < 0.75 &&
      Math.abs(live.y - mine.y) < 0.75 &&
      Math.abs(live.zoom - mine.zoom) < 1e-4,
  );
}

/** The subject's nodes, ordered the way the aim wants them: live work first, and
 * within each the most recent news. */
function orderedSeen(
  fronts: RunFrontsState,
  nodeIds: readonly string[],
): { nodeId: string; record: SeenRunNode }[] {
  return nodeIds
    .map((nodeId) => ({ nodeId, record: fronts.nodes.get(nodeId) }))
    .filter(
      (entry): entry is { nodeId: string; record: SeenRunNode } =>
        entry.record !== undefined,
    )
    .sort((a, b) => {
      if (a.record.running !== b.record.running) {
        return a.record.running ? -1 : 1;
      }
      return b.record.seq - a.record.seq;
    });
}

/** Measured size, falling back to the layout's own guess while ReactFlow has not
 * measured yet. Split out so `attentionPointFor` stays a null check plus a
 * struct build rather than carrying every fallback branch itself. */
function nodeSize(node: Node): { width: number; height: number } {
  return {
    // ReactFlow fills these in once it has measured; a node still waiting for
    // its first `dimensions` change gets the layout's own guess.
    width: node.measured?.width ?? node.width ?? NODE_FALLBACK_WIDTH,
    height: node.measured?.height ?? node.height ?? NODE_FALLBACK_HEIGHT,
  };
}

/** Where a node is on the canvas, or null when there is nothing to point at:
 * deleted mid-run, or not in this canvas at all (a sub-workflow's node arriving
 * on the parent's stream). */
function attentionPointFor(
  node: Node | undefined,
  record: SeenRunNode,
): AttentionPoint | null {
  const position = node?.position;
  if (!node || !position) return null;

  const { width, height } = nodeSize(node);
  return {
    nodeId: node.id,
    x: position.x,
    y: position.y,
    width,
    height,
    running: record.running,
    since: record.since,
  };
}

/** How close together two results have to land to be one closing moment. The
 * choreography paces distinct beats at least a dwell apart (180 ms), so results
 * inside this window arrived in the same release — a join and an End, say, or two
 * branch ends. */
const SETTLE_MOMENT_MS = 100;

/** A point in the camera's terms: centre and size. */
function focusOfPoint(point: AttentionPoint): CameraFocus {
  return {
    x: point.x + point.width / 2,
    y: point.y + point.height / 2,
    width: point.width,
    height: point.height,
  };
}

/** The sinks that finished in the run's last moment, on this canvas. */
function lastSinks(
  fronts: RunFrontsState,
  nodes: readonly Node[],
  at: number,
): { focus: CameraFocus; isEnd: boolean }[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const sinks: { focus: CameraFocus; isEnd: boolean }[] = [];

  for (const [nodeId, record] of fronts.nodes) {
    if (record.running || at - record.since > SETTLE_MOMENT_MS) continue;
    if ((fronts.successors.get(nodeId)?.length ?? 0) > 0) continue;

    const node = byId.get(nodeId);
    const point = attentionPointFor(node, record);
    if (!point) continue;

    sinks.push({ focus: focusOfPoint(point), isEnd: node?.type === "end" });
  }

  return sinks;
}

/**
 * What a right-aligned closing shot is anchored on.
 *
 * The newest result is not enough. Two branch ends can finish in the same frame,
 * and anchoring on whichever reported last pushed the other off the right of the
 * frame — on a real run, anchoring a branch end left the workflow's End 179 px
 * outside it. So the anchor is the right-most sink of that moment, which keeps
 * everything that landed together on screen.
 *
 * When they cannot all fit, the workflow's End matters more than a branch end:
 * the shot is the end of the story, not the end of a side quest.
 */
function closingAnchor(
  sinks: readonly { focus: CameraFocus; isEnd: boolean }[],
  fallback: CameraFocus,
  box: CameraViewport,
  zoom: number,
): CameraFocus {
  const first = sinks[0];
  if (!first) return fallback;

  let rightMost = first;
  let left = Infinity;
  let right = -Infinity;

  for (const sink of sinks) {
    const sinkLeft = sink.focus.x - sink.focus.width / 2;
    const sinkRight = sink.focus.x + sink.focus.width / 2;
    if (sinkRight > rightMost.focus.x + rightMost.focus.width / 2) {
      rightMost = sink;
    }
    left = Math.min(left, sinkLeft);
    right = Math.max(right, sinkRight);
  }

  const allFit = (right - left) * Math.max(zoom, 1e-6) <= box.width;
  if (!allFit) {
    const end = sinks.find((sink) => sink.isEnd);
    if (end) return end.focus;
  }

  return rightMost.focus;
}

/**
 * The composition a run ends on, or null while there is still something to watch.
 *
 * `shown` is the aim's live edge, which is the whole answer to "is anything
 * running": every working node is in it, so a single point that is not running
 * means the run has stopped on that result. `fronts` says whether the graph has
 * steps after that result — the difference between a run that ended (right-align
 * the last node) and one that stopped mid-graph (centre it, with what did not run
 * still in view). Everything else belongs to `restingFraming`.
 */
function closingShot(
  shown: readonly AttentionPoint[],
  focus: CameraFocus | null,
  fronts: RunFrontsState,
  nodes: readonly Node[],
  box: CameraViewport,
  zoom: number,
  ending: boolean,
): CameraFraming | null {
  const only = shown[0];
  if (!ending || !focus || !only || only.running || shown.length > 1) {
    return null;
  }

  const continues = (fronts.successors.get(only.nodeId)?.length ?? 0) > 0;
  const anchor = continues
    ? focus
    : closingAnchor(lastSinks(fronts, nodes, only.since), focus, box, zoom);

  return restingFraming(anchor, continues, box, zoom);
}

/**
 * The live edge of a front: every node still working, and the one result behind
 * them, in the order the aim wants them.
 *
 * `ordered` arrives newest-first with live work ahead of finished work, so the
 * edge is a prefix of it. One result, not the attention window's worth: a run
 * that finishes inside that window — a fast run — would otherwise offer its whole
 * row, and an aim that wide buys a zoom that reads nothing. One step of history
 * is all it takes to cross the instant a node finishes smoothly.
 *
 * With nothing working there is no edge to put a result behind, and the newest
 * result is where the run stopped: the aim rests on it rather than holding the
 * two of them level.
 */
function liveEdge(
  ordered: readonly { nodeId: string; record: SeenRunNode }[],
): readonly { nodeId: string; record: SeenRunNode }[] {
  const firstFinished = ordered.findIndex(({ record }) => !record.running);
  if (firstFinished < 0) return ordered;

  // `firstFinished` is how many running nodes lead the list, so it is also the
  // index of the newest result: one slot past it, not two.
  return ordered.slice(0, firstFinished + 1);
}

/**
 * What the camera is attending to on the subject branch, newest first.
 *
 * Only the subject's nodes. That restriction is the fix for the defect this
 * replaced: with every branch in here, any weighting scheme re-picked a winner
 * whenever a different branch reported, and the aim jumped between them at the
 * event rate.
 *
 * Within the branch it is the live edge — see `liveEdge` — so `points[0]` is
 * where the branch is now and the only history is the result it has just left.
 */
function attentionPoints(
  fronts: RunFrontsState,
  subject: number | null,
  nodes: readonly Node[],
  now: number,
): AttentionPoint[] {
  const front = liveFront(fronts, subject);
  if (!front) return [];

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const points: AttentionPoint[] = [];

  for (const { nodeId, record } of liveEdge(
    orderedSeen(fronts, front.nodeIds),
  )) {
    if (points.length >= ATTENTION_POINTS_MAX) break;

    // Long finished and far outweighed by anything live: keeping it would only
    // cost arithmetic. The first entry is always kept, because with nothing
    // running it is the only thing left to look at.
    const faded = !record.running && now - record.since > ATTENTION_WINDOW_MS;
    if (points.length > 0 && faded) continue;

    const point = attentionPointFor(byId.get(nodeId), record);
    if (point) points.push(point);
  }

  return points;
}

function readViewportBox(
  element: HTMLElement | null,
  minimapVisible: boolean,
): CameraViewport | null {
  if (!element) return null;

  const { width, height } = element.getBoundingClientRect();
  // Mid-mount, or a collapsed pane: there is no meaningful framing to compute.
  if (width < 1 || height < 1) return null;

  return {
    width,
    height,
    insetTop: CanvasToolbarBand,
    // The minimap is the tallest fixture on the canvas floor when it is
    // showing; when it is hidden the action stack is, and both derive from the
    // same geometry `canvasActionsBottom` owns.
    insetBottom: canvasActionsBottom(minimapVisible),
  };
}

/** A loop that stopped has no idea how long it was away, so it starts its clock
 * fresh rather than integrating the whole gap as one step. */
function elapsedSince(lastFrameAt: number, now: number): number {
  return lastFrameAt > 0 ? now - lastFrameAt : 0;
}

/**
 * The camera's state for this frame, or null when the live transform is not one
 * the camera wrote.
 *
 * Null is the user having taken over: almost certainly the zoom or fit-view
 * buttons on ReactFlow's controls, which pass no source event and so never reach
 * `onMoveStart` — but whatever it was, it was not the camera, and the rule is
 * that the camera loses. The opening frame has no state to carry, and adopts the
 * live transform rather than assuming one: the camera is taking over from the
 * user, who may have left the canvas anywhere.
 */
function frameMotion(
  live: Viewport,
  box: CameraViewport,
  motionRef: MutableRefObject<CameraMotion | null>,
  writtenRef: MutableRefObject<Viewport[]>,
  engageRef: MutableRefObject<boolean>,
): CameraMotion | null {
  const carried = motionRef.current;
  if (carried) {
    return wasWrittenHere(live, writtenRef.current) ? carried : null;
  }

  writtenRef.current = [live];
  const adopted = adoptCamera(live, box, engageRef.current);
  engageRef.current = false;
  return adopted;
}

/** One frame of camera: choose the branch, aim at it, plan a crane move if the
 * branch changed, and then either step the springs or fly the closing shot. */
function integrateFrame(
  motion: CameraMotion,
  box: CameraViewport,
  fronts: RunFrontsState,
  now: number,
  elapsed: number,
  points: (subject: number | null, now: number) => AttentionPoint[],
  subjectRef: MutableRefObject<number | null>,
  settle: {
    readonly ending: boolean;
    readonly nodes: readonly Node[];
    readonly bounds: Rect;
    readonly closing: MutableRefObject<ClosingMove | null>;
  },
): CameraMotion {
  const subject = chooseSubject(fronts, now);
  const shown = points(subject, now);
  const focus = attentionFocus(
    shown,
    now,
    attentionRadius(box, motion.zoom),
    lookingAt(motion, box),
  );

  // The branch changed — either a handoff, or the opening move of a run, which
  // is the same problem: the camera is here and the thing to watch is there. A
  // short trip stays a pan; a long one becomes a crane move.
  let aimed = motion;
  if (subject !== subjectRef.current) {
    subjectRef.current = subject;
    aimed = planCrossing(motion, focus, box, settle.bounds);
  }

  const shot = closingShot(
    shown,
    focus,
    fronts,
    settle.nodes,
    box,
    aimed.workZoom,
    settle.ending,
  );
  if (!shot) {
    settle.closing.current = null;
    return stepCamera(
      aimed,
      focus,
      box,
      elapsed,
      prefersReducedMotion(),
      settle.bounds,
    );
  }
  const target = keepOnGraph(shot, settle.bounds, box);

  // The run is over and the shot is composed: from here the camera is a timed
  // move to a mark, not a spring following anything. The timeline starts on the
  // first frame that has a mark; reduced motion lands on it at once.
  const move = settle.closing.current ?? {
    startedAt: now,
    from: aimed,
    target,
  };
  settle.closing.current = move;

  const elapsedMs = prefersReducedMotion()
    ? Number.POSITIVE_INFINITY
    : now - move.startedAt;
  return closingMotion(move.from, move.target, box, elapsedMs);
}

/**
 * Moving, as a fact the canvas can render from: true for the whole of a burst of
 * motion, false while the camera waits. Flipped on the camera's own frames, so it
 * changes at the edges of motion rather than sixty times a second.
 */
function noteMoving(
  motion: CameraMotion,
  movingRef: MutableRefObject<boolean>,
  setMoving: (moving: boolean) => void,
): void {
  const moving = !isAtRest(motion);
  if (movingRef.current === moving) return;

  movingRef.current = moving;
  setMoving(moving);
}

/**
 * Write the transform, snapped to the device-pixel grid and skipped when it
 * lands where the last one did.
 *
 * The snap is what keeps the canvas sharp while the camera moves — see
 * `snapTransform`. It also subsumes the sub-pixel guard this used to carry: a
 * snapped translation either moves a whole device pixel or does not move, so the
 * tail of every ease-out stops writing on its own rather than against a
 * threshold picked by hand. Returns the transforms now known to be the camera's.
 */
function writeViewport(
  instance: RunCameraInstance,
  next: Viewport,
  written: readonly Viewport[],
): Viewport[] {
  const snapped = snapTransform(
    next,
    typeof window === "undefined" ? 1 : window.devicePixelRatio,
  );
  const [last] = written;
  if (
    last &&
    snapped.x === last.x &&
    snapped.y === last.y &&
    Math.abs(snapped.zoom - last.zoom) <= 0.0002
  ) {
    return [...written];
  }

  instance.setViewport(snapped);
  return [snapped, ...written].slice(0, 4);
}

/** Nothing left to integrate: the motion has stopped, and — unless the run is
 * over, where only the last of the motion was owed — nothing is still fading out
 * of the aim. */
function hasArrived(
  motion: CameraMotion,
  fronts: RunFrontsState,
  now: number,
  ending: boolean,
): boolean {
  if (!isAtRest(motion)) return false;
  return ending || frontsSettled(fronts, now, ATTENTION_WINDOW_MS);
}

/**
 * The timer for the one decision that has no event coming to prompt it: leaving
 * a branch that is working but has gone quiet. Everything else waits for the run.
 */
function scheduleHandoff(
  fronts: RunFrontsState,
  now: number,
  wakeRef: MutableRefObject<ReturnType<typeof setTimeout> | null>,
  schedule: () => void,
): void {
  const wakeAt = nextHandoffAt(fronts, now);
  if (wakeAt === null) return;

  wakeRef.current = setTimeout(() => {
    wakeRef.current = null;
    schedule();
  }, Math.max(MIN_WAKE_MS, wakeAt - now));
}

/**
 * Points the camera at the branch of the run worth watching.
 *
 * The attention set is built from the *paced* releases rather than the runner's
 * events, so the camera arrives with the light rather than ahead of it. The work
 * is split three ways: `runFronts` decides which branch is the subject and when it
 * has handed the camera back, `utils/runCamera` is the physical model that gets
 * the camera there, and what is here is the frame loop, the event bookkeeping, and
 * the rule that the user always wins:
 *
 * - a workflow that can be read whole is not followed at all: the camera eases
 *   to the whole view, or stays put if it is all on screen already, and then
 *   holds still to the end. The choice is made again only when the canvas or the
 *   graph's box settles at something new;
 * - a larger one is followed from the far zoom, stepping back to it as part of
 *   the opening move however close the canvas was, so the run costs few moves;
 * - a hand on the canvas suspends it, and nothing re-engages it but the user;
 * - the end of the playback lets the camera coast to a stop where the run
 *   finished, because pulling back out to frame the whole graph would undo the
 *   arrival on every run, and a workflow gets run over and over. The overview is
 *   one click away on the controls.
 *
 * The loop runs only while there is something to do — while the camera is still
 * moving, or while a finished node is still fading out of the aim — and any event
 * restarts it. A run that spends thirty seconds waiting on one request costs no
 * frames at all; the one decision that has no event to prompt it, handing off from
 * a branch that has gone quiet, gets a timer instead of a spin. The loop also
 * stops while the canvas is covered and resumes on return.
 */
// fallow-ignore-next-line complexity -- every point of this score is hook-density: one per ref or callback declaration, and the hook's own cyclomatic complexity is 1. The refs are the camera's state (following, suspended, ending, the motion, the fronts, the frame and wake handles), and every decision made from them lives in the pure module-level functions above, in `utils/runCamera` and in `utils/runFronts`. Collapsing them into one record would move the same state behind a second name without removing a branch.
export default function useRunCamera({
  instanceRef,
  nodesRef,
  edgesRef,
  containerRef,
  lockedRef,
  minimapVisible = true,
}: UseRunCameraParams): UseRunCameraResult {
  const [isFollowing, setIsFollowing] = useState(false);
  const [isSuspended, setIsSuspended] = useState(false);
  const [isCameraMoving, setIsCameraMoving] = useState(false);

  // The same two facts as refs. Every decision below is made inside a frame or
  // an event handler, where the state values would be a render behind.
  const followingRef = useRef(false);
  const suspendedRef = useRef(false);
  /** The run is over; finish the move in flight and then let go. */
  const endingRef = useRef(false);
  /** Mirror of `isCameraMoving`, read and written on the camera's own frames. */
  const movingRef = useRef(false);

  /**
   * Which branch each node belongs to, which branch is being followed, and every
   * node the camera has been shown lately.
   *
   * Every shown node stays here for the length of the run, because the branch
   * grammar asks about all of them: a front's frontier, what a join is waiting
   * for, where the newest news is. It is not the aim. The aim reads only the live
   * edge of the subject branch plus one result behind it — keeping history in
   * this state costs a map lookup, while keeping it in the aim costs the zoom,
   * which is what a fast run used to lose.
   */
  const frontsRef = useRef<RunFrontsState | null>(null);
  /** The subject as of the last frame, so a change of branch can be recognised —
   * that, and only that, is what plans a crane move. */
  const subjectRef = useRef<number | null>(null);
  /** Set while the run is watched from one place rather than followed. */
  const stillRef = useRef<StillShot | null>(null);
  /** The still camera has arrived: no frame is owed until something changes. */
  const heldRef = useRef(false);
  /** The layout the current choice was made for; null asks the next frame to
   * choose. */
  const chosenKeyRef = useRef<string | null>(null);
  /** The layout last noticed, so only a change restarts the settling. */
  const seenKeyRef = useRef<string | null>(null);
  const settleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const reasonRef = useRef<ChoiceReason>("replan");
  /** The graph's box as of the last choice: a followed run never aims past it. */
  const boundsRef = useRef<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  const minimapRef = useRef(minimapVisible);
  minimapRef.current = minimapVisible;
  /** The closing move in flight: where it started, when, and its mark. */
  const closingRef = useRef<ClosingMove | null>(null);

  const motionRef = useRef<CameraMotion | null>(null);
  /** Set when the camera should recentre even though the focus is technically
   * close enough — the opening move, and the user asking to be taken back. */
  const engageRef = useRef(false);
  const frameRef = useRef<number | null>(null);
  const wakeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFrameAtRef = useRef(0);
  /** The loop, so the handoff timer can restart it without the two of them having
   * to be defined in terms of each other. */
  const stepRef = useRef<() => void>(() => {});
  /**
   * The last few transforms the camera itself put there, newest first.
   *
   * Kept so the camera can recognise a viewport it did not set — the zoom and
   * fit-view buttons on ReactFlow's own controls move it without any source
   * event, so `onMoveStart` cannot report them and they would otherwise be
   * silently undone on the next frame. More than one is remembered because
   * `setViewport` applies through a zero-duration d3 transition, so the value
   * read back is a frame or so behind the value written.
   */
  const writtenRef = useRef<Viewport[]>([]);
  const isCovered = useCanvasSurfaceStore((state) => state.isCovered);
  /** Same fact as a ref for frames and timers. Seeded from the store so a run that
   * starts on a covered canvas never schedules its first frame. */
  const coveredRef = useRef(useCanvasSurfaceStore.getState().isCovered);
  /** The canvas has had a real size during this run. A zero size before that is
   * first-mount measurement and is retried every frame; after it, it is a
   * collapse and is waited out on a slow timer. */
  const measuredRef = useRef(false);

  const cancelFrame = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (wakeRef.current !== null) {
      clearTimeout(wakeRef.current);
      wakeRef.current = null;
    }
  }, []);

  /** The subject branch's attention set, read off the live canvas nodes. */
  const collectPoints = useCallback(
    (subject: number | null, now: number): AttentionPoint[] => {
      const fronts = frontsRef.current;
      if (!fronts) return [];

      return attentionPoints(fronts, subject, nodesRef.current, now);
    },
    [nodesRef],
  );

  /** Forget everything about how the run is being watched. */
  const forgetChoice = useCallback(() => {
    if (settleRef.current !== null) clearTimeout(settleRef.current);
    settleRef.current = null;
    stillRef.current = null;
    heldRef.current = false;
    chosenKeyRef.current = null;
    seenKeyRef.current = null;
  }, []);

  const release = useCallback(() => {
    cancelFrame();
    forgetChoice();
    observerRef.current?.disconnect();
    observerRef.current = null;
    followingRef.current = false;
    suspendedRef.current = false;
    endingRef.current = false;
    measuredRef.current = false;
    engageRef.current = false;
    motionRef.current = null;
    writtenRef.current = [];
    frontsRef.current = null;
    subjectRef.current = null;
    closingRef.current = null;
    movingRef.current = false;
    setIsFollowing(false);
    setIsSuspended(false);
    setIsCameraMoving(false);
  }, [cancelFrame, forgetChoice]);

  const suspend = useCallback(() => {
    if (!followingRef.current || suspendedRef.current) return;

    cancelFrame();
    suspendedRef.current = true;
    setIsSuspended(true);
    // The camera stops where it is, mid-glide or not: whatever froze for the
    // motion can thaw, because the viewport is the user's again.
    movingRef.current = false;
    setIsCameraMoving(false);
  }, [cancelFrame]);

  /** Ask for a frame if one is not already coming. Goes through `stepRef` so the
   * loop and the things that restart it are not defined in terms of each other. */
  const schedule = useCallback(() => {
    if (!followingRef.current || suspendedRef.current) return;
    if (coveredRef.current || heldRef.current) return;
    if (frameRef.current !== null) return;
    if (wakeRef.current !== null) {
      clearTimeout(wakeRef.current);
      wakeRef.current = null;
    }

    lastFrameAtRef.current = 0;
    frameRef.current = requestAnimationFrame(() => stepRef.current());
  }, []);

  /** The canvas was resized or the graph's box moved: choose again, once it has
   * stopped changing. */
  const noticeLayout = useCallback(() => {
    if (!followingRef.current || endingRef.current) return;
    // Not chosen yet: the first choice will see this layout anyway.
    if (chosenKeyRef.current === null) return;

    const box = readViewportBox(containerRef.current, minimapRef.current);
    if (!box) return;
    const key = layoutKey(box, nodesRef.current);
    if (key === seenKeyRef.current) return;
    seenKeyRef.current = key;

    if (settleRef.current !== null) clearTimeout(settleRef.current);
    settleRef.current = setTimeout(() => {
      settleRef.current = null;
      if (endingRef.current || key === chosenKeyRef.current) return;
      chosenKeyRef.current = null;
      heldRef.current = false;
      schedule();
    }, REPLAN_SETTLE_MS);
  }, [containerRef, nodesRef, schedule]);

  // After every render, because that is when added or moved nodes and a toggled
  // minimap show; a resize that renders nothing comes from the observer.
  useEffect(noticeLayout);

  /** Choose how to watch, on the first frame and after the layout changed. */
  const chooseMode = useCallback(
    (
      box: CameraViewport,
      live: Viewport,
      carried: CameraMotion,
    ): CameraMotion => {
      const wasStill = stillRef.current !== null;
      const still = chooseStill(
        nodesRef.current,
        box,
        live,
        carried,
        reasonRef.current === "resume",
      );
      const starting = reasonRef.current === "start";
      stillRef.current = still;
      reasonRef.current = "replan";
      boundsRef.current = nodeBounds(nodesRef.current);
      chosenKeyRef.current = layoutKey(box, nodesRef.current);
      seenKeyRef.current = chosenKeyRef.current;

      if (still) return carried;
      // A follow that is beginning — the run's start, or a run that has outgrown
      // its still view — steps back to the far zoom. So does one already that
      // far out, whose view may have been resized; a closer zoom the user
      // resumed with is kept.
      const beginning = starting || wasStill;
      if (!beginning && carried.workZoom > COMFORT_ZOOM) return carried;
      const workZoom = followZoomFor(boundsRef.current, box);
      if (!beginning) return { ...carried, workZoom };
      subjectRef.current = null;
      return { ...adoptCamera(live, box, true), workZoom };
    },
    [nodesRef],
  );

  /** One frame of a run watched from one place: the move there, then nothing. */
  const stepStill = useCallback(
    (
      instance: RunCameraInstance,
      box: CameraViewport,
      carried: CameraMotion,
      mark: CameraFraming | null,
      elapsed: number,
    ) => {
      const motion = mark
        ? easeCamera(carried, mark, box, elapsed, prefersReducedMotion())
        : holdCamera(carried);
      motionRef.current = motion;
      noteMoving(motion, movingRef, setIsCameraMoving);
      if (mark) {
        writtenRef.current = writeViewport(
          instance,
          transformOf(motion, box),
          writtenRef.current,
        );
      }

      if (!isAtRest(motion)) {
        frameRef.current = requestAnimationFrame(() => stepRef.current());
        return;
      }
      if (endingRef.current) release();
      else heldRef.current = true;
    },
    [release],
  );

  /** Mid-mount, a canvas with no size yet, or no run to follow: wait rather
   * than giving up on the run; otherwise hand the frame its inputs. */
  const waitForViewport = useCallback(() => {
    const instance = instanceRef.current;
    const box = readViewportBox(containerRef.current, minimapVisible);
    const fronts = frontsRef.current;
    const now = Date.now();

    if (box) measuredRef.current = true;
    if (instance && box && fronts) return { instance, box, fronts, now };

    lastFrameAtRef.current = now;
    if (!box && measuredRef.current) {
      if (endingRef.current) {
        release();
        return null;
      }
      wakeRef.current = setTimeout(() => {
        wakeRef.current = null;
        schedule();
      }, COLLAPSED_RECHECK_MS);
      return null;
    }
    frameRef.current = requestAnimationFrame(() => stepRef.current());
    return null;
  }, [containerRef, minimapVisible, release, schedule]);

  // fallow-ignore-next-line complexity -- one animation frame: each guard returns before the next reads or writes camera state, so the order is the logic
  const step = useCallback(() => {
    frameRef.current = null;
    if (!followingRef.current || suspendedRef.current) return;
    // Covered while this frame was already in flight: the cover effect cancels
    // frames, but a callback that had fired is allowed to find out here.
    if (coveredRef.current) return;

    const ready = waitForViewport();
    if (!ready) return;
    const { instance, box, fronts, now } = ready;

    const elapsed = elapsedSince(lastFrameAtRef.current, now);
    lastFrameAtRef.current = now;

    const live = instance.getViewport();
    const adopted = frameMotion(
      live,
      box,
      motionRef,
      writtenRef,
      engageRef,
    );
    if (!adopted) {
      suspend();
      return;
    }
    const carried =
      chosenKeyRef.current === null ? chooseMode(box, live, adopted) : adopted;
    if (stillRef.current) {
      stepStill(instance, box, carried, stillRef.current.mark, elapsed);
      return;
    }

    const motion = integrateFrame(
      carried,
      box,
      fronts,
      now,
      elapsed,
      collectPoints,
      subjectRef,
      {
        ending: endingRef.current,
        nodes: nodesRef.current,
        bounds: boundsRef.current,
        closing: closingRef,
      },
    );
    motionRef.current = motion;
    noteMoving(motion, movingRef, setIsCameraMoving);
    writtenRef.current = writeViewport(
      instance,
      transformOf(motion, box),
      writtenRef.current,
    );

    if (hasArrived(motion, fronts, now, endingRef.current)) {
      // The run is over and the last of the motion is spent: let go. Otherwise
      // there is still a run to follow, and nothing to integrate until it says
      // something — bar the one deadline no event will prompt.
      if (endingRef.current) {
        release();
        return;
      }
      scheduleHandoff(fronts, now, wakeRef, schedule);
      return;
    }

    frameRef.current = requestAnimationFrame(step);
  }, [chooseMode, collectPoints, containerRef, instanceRef, minimapVisible, release, schedule, stepStill, suspend, waitForViewport]);

  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    coveredRef.current = isCovered;

    if (isCovered) {
      // Nothing is visible: no frames, no handoff timer. A run that was only
      // finishing its closing move has nothing left to show, so it is released.
      cancelFrame();
      movingRef.current = false;
      setIsCameraMoving(false);
      if (endingRef.current) release();
      return;
    }

    // Back on screen: a live, un-suspended run is followed again. `schedule`
    // is a no-op for anything else, and resets the frame clock so the time spent
    // covered is not integrated as one step.
    schedule();
  }, [isCovered, cancelFrame, release, schedule]);

  const resume = useCallback(() => {
    if (!followingRef.current || !suspendedRef.current) return;

    suspendedRef.current = false;
    setIsSuspended(false);
    // The user's viewport is now the camera's starting point, and asking to be
    // taken back is a request to be recentred whether or not the deadzone agrees
    // — and, if the run has moved on somewhere else entirely while they were
    // looking around, to be flown there rather than dropped there.
    motionRef.current = null;
    writtenRef.current = [];
    subjectRef.current = null;
    engageRef.current = true;
    forgetChoice();
    reasonRef.current = "resume";
    schedule();
  }, [forgetChoice, schedule]);

  const onViewportInteraction = useCallback(
    (event: MouseEvent | TouchEvent | null) => {
      // A null source event is the camera hearing itself. ReactFlow already
      // drops those before `onMoveStart` — its d3 handlers return early without
      // one — so the camera writing the viewport sixty times a second is silent
      // here; this stays as the guard that makes that guarantee ours rather than
      // theirs. Anything else is a hand on the canvas, including one that grabs
      // it mid-glide, which is exactly when someone decides they would rather
      // look somewhere else.
      if (!event) return;
      suspend();
    },
    [suspend],
  );

  const camera = useMemo<RunCameraHandle>(() => {
    return {
      onRunStart: (entryNodeIds) => {
        // Topology and layout are snapshotted per run, like the choreography's:
        // the graph cannot change under a run, and reading it per frame would cost
        // the same answer sixty times a second. Positions come along because the
        // branch grammar prefers the branch the camera can watch without a trip.
        const fronts = createFronts(edgesRef.current, nodesRef.current);
        frontsRef.current = fronts;
        subjectRef.current = null;
        closingRef.current = null;
        forgetChoice();
        reasonRef.current = "start";
        observerRef.current?.disconnect();
        if (typeof ResizeObserver !== "undefined" && containerRef.current) {
          observerRef.current = new ResizeObserver(noticeLayout);
          observerRef.current.observe(containerRef.current);
        }

        // Entry points are the opening target but are never shown working: they
        // are released as `success`, so they are something to look at rather than
        // something to watch, and they fade like any other result.
        for (const nodeId of entryNodeIds) {
          noteNode(fronts, nodeId, false, Date.now());
        }

        const locked = lockedRef?.current === true;

        followingRef.current = true;
        suspendedRef.current = locked;
        endingRef.current = false;
        measuredRef.current = false;
        motionRef.current = null;
        writtenRef.current = [];
        engageRef.current = true;
        setIsFollowing(true);
        setIsSuspended(locked);

        // `schedule` returns early while suspended anyway; not calling it says
        // the lock is the reason rather than leaving that to be inferred.
        if (!locked) schedule();
      },

      onNodeShown: (nodeId, status) => {
        const fronts = frontsRef.current;
        if (!followingRef.current || endingRef.current || !fronts) return;

        // A node that lit up does not age at all until it finishes; a result
        // starts fading from the moment it appears.
        noteNode(fronts, nodeId, !isTerminalStatus(status), Date.now());

        // Tracked even while suspended, so resuming lands on the live front
        // rather than on wherever the run had got to when the user took over.
        schedule();
      },

      onRunSettled: () => {
        if (!followingRef.current) return;

        // Nothing more will arrive, so the camera finishes whatever it was doing
        // and lets go. If the user has taken over, or the canvas is covered
        // (nothing is on screen to finish), there is nothing to finish —
        // release at once.
        endingRef.current = true;
        if (suspendedRef.current || coveredRef.current || heldRef.current) {
          release();
          return;
        }
        schedule();
      },
    };
  }, [containerRef, edgesRef, forgetChoice, lockedRef, noticeLayout, release, schedule]);

  useEffect(
    () => () => {
      cancelFrame();
      forgetChoice();
      observerRef.current?.disconnect();
    },
    [cancelFrame, forgetChoice],
  );

  return {
    camera,
    isFollowing,
    isSuspended,
    isCameraMoving,
    suspend,
    resume,
    onViewportInteraction,
  };
}
