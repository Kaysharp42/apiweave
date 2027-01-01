import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { isMapEdgeId } from "../utils/mapView";
import { Plus, Trash2 } from "lucide-react";
import type { NodeStatus } from "../types/NodeStatus";
import type { EdgePresentation } from "../types/EdgePresentation";
import type { EdgePhase } from "../types/EdgePhase";
import type { EdgeFillProps } from "../types/EdgeFillProps";
import type { EdgeKeysProps } from "../types/EdgeKeysProps";
import { EdgeRoutesContext } from "../contexts/EdgeRoutesContext";
import { InsertOnEdgeContext } from "../contexts/InsertOnEdgeContext";
import { RealEdgesContext } from "../contexts/RealEdgesContext";
import { edgeRoutePath } from "../utils/edgeRoutePath";

interface CustomEdgeData {
  animated?: boolean;
  [key: string]: unknown;
}

type CustomEdgeProps = EdgeProps<Edge<CustomEdgeData>>;

const EMPTY_EDGE_STYLE: CSSProperties = {};

/**
 * How far the colour creeps out of a working node before control actually
 * leaves it. Small enough to read as "armed", not as "already arrived".
 *
 * The single source for this value: the dash overlay parks at `1 - ARM` and the
 * travelling head starts its run from `ARM`, so the head never appears behind
 * the colour it is supposed to be laying down.
 */
const ARM_FRACTION = 0.12;

/** Untraversed plumbing vs. a path the run has taken. */
const IDLE_WIDTH = 1;

/**
 * Nothing is written on an edge.
 *
 * A `pass` branch used to be painted in the success token, which put run
 * colour on a canvas that had never been run — a resting pass branch was
 * `--aw-status-success` at 35%, a traversed one the same token at 55%, and
 * nobody can tell those apart. Colour on an edge now means one thing: control
 * went through here.
 *
 * The branch is identified where it starts, by the pass/fail socket it leaves
 * (`AssertionNode.tsx` pins those green and red, with a name on hover). A chip
 * repeating that mid-path was tried and dropped: bezier midpoints sit nowhere
 * near the edge on a fanned-out graph, so the labels read as free-floating
 * badges rather than as anything attached to a branch.
 */

/**
 * An edge takes its state from the node it leaves. Idle plumbing is a
 * hairline; a live edge is the path the run is taking (DESIGN.md §7).
 */
export function presentationFor(status: NodeStatus): EdgePresentation {
  switch (status) {
    case "running":
      return {
        stroke: "var(--aw-status-running)",
        strokeWidth: 1.5,
        dash: undefined,
        phase: "armed",
      };
    case "success":
      return {
        stroke:
          "color-mix(in srgb, var(--aw-status-success) 55%, transparent)",
        strokeWidth: 1.5,
        dash: undefined,
        phase: "traversed",
      };
    case "error":
      return {
        stroke: "var(--aw-status-error)",
        strokeWidth: 1.5,
        dash: undefined,
        phase: "traversed",
      };
    case "warning":
      return {
        stroke: "var(--aw-status-warning)",
        strokeWidth: 1.5,
        dash: undefined,
        phase: "traversed",
      };
    case "skipped":
      return {
        stroke: "var(--aw-edge-idle)",
        strokeWidth: IDLE_WIDTH,
        dash: "2 6",
        phase: "resting",
      };
    default:
      return {
        stroke: "var(--aw-edge-idle)",
        strokeWidth: IDLE_WIDTH,
        dash: undefined,
        phase: "resting",
      };
  }
}

/**
 * Which state the path really carries, given the source and the socket it
 * leaves.
 *
 * An assertion routes on its outcome (`executor.ts`, "Assertion routing"): a
 * passed assertion follows only its `pass` edges and a failed one only its
 * `fail` edges. The other socket's edges carried nothing, so they rest as
 * skipped instead of taking the source's colour (N2). The runner never marks an
 * untaken branch's target, which stays idle, so the socket is the only reliable
 * signal. Its `skipped` means a node the cancel cut short, whose incoming edge
 * *was* traversed, so the target's status is deliberately not consulted.
 */
export function effectiveEdgeStatus(
  sourceStatus: NodeStatus,
  sourceHandle: string | null | undefined,
): NodeStatus {
  if (sourceHandle === "fail" && sourceStatus === "success") return "skipped";
  if (sourceHandle === "pass" && sourceStatus === "error") return "skipped";
  return sourceStatus;
}

/**
 * The base path's appearance before the run fill is laid over it.
 *
 * Selection marks a resting edge in the neutral selection ink and gives it a
 * little more weight. A live edge keeps the idle base under its overlay (the
 * armed stub and the traversed fill are painted by the overlay), so selection
 * can never repaint a path the run is using.
 */
export function baseEdgeStroke(
  presentation: EdgePresentation,
  selected: boolean,
): { stroke: string; strokeWidth: number } {
  if (selected && presentation.phase === "resting") {
    return { stroke: "var(--aw-select)", strokeWidth: 1.5 };
  }
  if (presentation.phase === "resting") {
    return { stroke: presentation.stroke, strokeWidth: IDLE_WIDTH };
  }
  return { stroke: "var(--aw-edge-idle)", strokeWidth: IDLE_WIDTH };
}

/** The path's own paint: the previous traversal's colour while a fill covers it, else its resting paint. */
function restPaint(
  trail: string | null,
  resting: { stroke: string; strokeWidth: number },
  presentation: EdgePresentation,
): { stroke: string; strokeWidth: number } {
  return {
    stroke: trail ?? resting.stroke,
    strokeWidth: trail ? presentation.strokeWidth : resting.strokeWidth,
  };
}

/** Where the dash overlay parks for a phase, as a fraction of the path. */
function revealOffset(presentation: EdgePresentation): number {
  switch (presentation.phase) {
    case "traversed":
      return 0;
    case "armed":
      return 1 - ARM_FRACTION;
    default:
      return 1;
  }
}

type FillAction =
  /** A run reset takes the canvas back to quiet: the previous run's colours
   * are history, not context for the next one. */
  | { kind: "reset" }
  /** Not yet traversed (idle or armed): no fill to show. */
  | { kind: "hold" }
  /** Mounting straight into `traversed` is a finished run being reloaded.
   * Nothing travelled, so nothing animates. */
  | { kind: "settled" }
  /** Control just finished crossing: start the reveal. */
  | { kind: "fill" };

/** What a phase transition should do to the fill overlay, decided from the
 * phase alone — the caller supplies the trail colour to paint. */
function fillActionFor(phase: EdgePhase, previousPhase: EdgePhase): FillAction {
  if (phase === "resting") return { kind: "reset" };
  if (phase !== "traversed") return { kind: "hold" };
  if (previousPhase === "traversed") return { kind: "settled" };
  return { kind: "fill" };
}

interface EdgeFillState {
  /**
   * A traversal is in flight: the head is travelling and the colour behind it
   * is being laid down. Cleared by the overlay's own `transitionend`, so the
   * duration is stated once, in CSS, and nothing here can drift from it.
   */
  filling: boolean;
  /**
   * What this edge showed the last time control finished passing through it.
   * The new colour advances *over* it, so a node that succeeds and then fails
   * on retry repaints from the source outward with its previous result still
   * visible ahead of the head — rather than the whole path flipping at once.
   */
  trail: string | null;
  /** The overlay's own `transitionend` says the reveal has finished playing. */
  stopFilling: () => void;
}

/** Owns the fill/trail state machine for one edge's phase transitions. Split
 * out of `CustomEdge` so the render stays a single, easily-scanned hook call. */
function useEdgeFill(phase: EdgePhase, stroke: string): EdgeFillState {
  const [filling, setFilling] = useState(false);
  const [trail, setTrail] = useState<string | null>(null);

  const lastPhase = useRef(phase);
  const lastTraversed = useRef<string | null>(phase === "traversed" ? stroke : null);

  useEffect(() => {
    const previous = lastPhase.current;
    lastPhase.current = phase;

    switch (fillActionFor(phase, previous).kind) {
      case "reset":
        lastTraversed.current = null;
        setTrail(null);
        setFilling(false);
        break;
      case "hold":
        setFilling(false);
        break;
      case "settled":
        break;
      case "fill":
        setTrail(lastTraversed.current);
        setFilling(true);
        break;
    }
  }, [phase]);

  // Runs after the effect above, so a fill starting this commit still reads the
  // *previous* traversed colour as its trail.
  useEffect(() => {
    if (phase === "traversed") lastTraversed.current = stroke;
  }, [phase, stroke]);

  const stopFilling = useCallback(() => setFilling(false), []);

  return { filling, trail, stopFilling };
}

/**
 * Read the source node's status straight from the store rather than
 * duplicating it onto every edge's data. One source of truth, no edge-sync
 * pass on every status change, and nothing to go stale. The selector returns
 * a string, so an edge only re-renders when its own source changes state.
 */
function useSourceStatus(source: string): NodeStatus {
  return useStore((state) => {
    const node = state.nodeLookup.get(source);
    const status = (node?.data as { executionStatus?: string } | undefined)
      ?.executionStatus;
    return (status ?? "idle") as NodeStatus;
  });
}

const EDGE_KEY =
  "flex cursor-pointer items-center justify-center rounded-full bg-key shadow-key transition-colors duration-aw-fast ease-aw-standard focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset) motion-reduce:transition-none";

/** Shown when asked for, and while the pointer or the keyboard is on either key. */
function keyReveal(show: boolean): string {
  return `flex transition-opacity duration-aw-fast ease-aw-standard group-hover/edge:opacity-100 group-focus-within/edge:opacity-100 motion-reduce:transition-none ${show ? "opacity-100" : "opacity-0"}`;
}

/**
 * The keys of an edge, revealed by hover, selection or focus. The one that adds
 * stands at the midpoint; deleting stands apart from it, so a press meant for
 * one does not do the other.
 */
function EdgeKeys({ id, labelX, labelY, show, showAdd, onAdd, onDelete }: EdgeKeysProps) {
  // A map's merged line stands for no one connection to add to or delete.
  if (isMapEdgeId(id)) return null;
  return (
    <EdgeLabelRenderer>
      <div
        style={{
          position: "absolute",
          transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
          pointerEvents: "all",
        }}
        className="nodrag nopan group/edge"
      >
        {/*
          Revealed anywhere on the edge (the hover path above sets
          `hovered`), on a selected edge, on the keys themselves, and on
          keyboard focus. The focus rule is what keeps these reachable at all:
          the buttons stay in the tab order and uncover themselves when
          focused, where the previous `hover:opacity-100` left edge deletion
          mouse-only.
        */}
        {onAdd && (
          <div className={keyReveal(showAdd)}>
            <button
              type="button"
              data-edge-id={id}
              className={`${EDGE_KEY} h-6 w-6 text-text-primary`}
              onClick={onAdd}
              title="Add a step here"
              aria-label="Add a step here"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {/* Out of the flow beside the plus, which keeps the midpoint. The gap is
            padding, so the pointer can cross it without losing the key. */}
        <div className={`${keyReveal(show)} ${onAdd ? "absolute top-1/2 left-full -translate-y-1/2 pl-2" : ""}`}>
          <button
            type="button"
            data-edge-id={id}
            className={`${EDGE_KEY} h-5 w-5 text-text-secondary hover:text-status-error`}
            onClick={onDelete}
            title="Delete edge"
            aria-label="Delete edge"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    </EdgeLabelRenderer>
  );
}

/**
 * The colour a traversal lays down over the resting path, and the dot that
 * leads it while it fills.
 */
function EdgeFill({
  path,
  stroke,
  presentation,
  filling,
  stopFilling,
}: EdgeFillProps) {
  return (
    <>
      {/*
        The state overlay. Always mounted, even at rest, because a reveal can
        only animate on an element that was already there — mounting it at
        `strokeDashoffset: 0` would snap the edge to its final colour, which is
        the instant flip this replaces.

        `pathLength={1}` normalises the dash maths to a fraction of the path, so
        one offset value is correct for an edge of any length.
      */}
      <path
        className="aw-edge-fill"
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={presentation.strokeWidth}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={revealOffset(presentation)}
        onTransitionEnd={(event) => {
          if (event.propertyName === "stroke-dashoffset") stopFilling();
        }}
      />

      {/*
        The head of the fill, not a courier doing laps. It is mounted only for
        the length of one traversal and takes its duration from the same token
        as the reveal, so the two stay locked together.
      */}
      {filling && (
        <circle
          className="aw-edge-flow-dot animate-edge-fill motion-reduce:hidden"
          r={3}
          cx={0}
          cy={0}
          fill={stroke}
          style={
            {
              offsetPath: `path("${path}")`,
              "--aw-edge-arm": `${ARM_FRACTION * 100}%`,
            } as CSSProperties
          }
        />
      )}
    </>
  );
}

function CustomEdge({
  id,
  source,
  sourceHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  style = EMPTY_EDGE_STYLE,
  markerEnd = "",
}: CustomEdgeProps) {
  const { deleteElements } = useReactFlow();
  const [hovered, setHovered] = useState(false);

  const sourceStatus = useSourceStatus(source);

  // Set when a curve would cross the steps.
  const route = useContext(EdgeRoutesContext).get(id);
  const [edgePath, labelX, labelY] = useMemo(
    () =>
      route
        ? edgeRoutePath(
            { x: sourceX, y: sourceY },
            { x: targetX, y: targetY },
            route,
          )
        : getBezierPath({
            sourceX,
            sourceY,
            sourcePosition,
            targetX,
            targetY,
            targetPosition,
          }),
    [route, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition],
  );

  const presentation = presentationFor(
    effectiveEdgeStatus(sourceStatus, sourceHandleId),
  );

  // Run state is the *only* input to an edge's colour: not the handle it
  // leaves, and nothing carried on `style` — see the note above the table.
  // Selection is the one exception, and only while the path is resting.
  const stroke = presentation.stroke;
  const resting = baseEdgeStroke(presentation, Boolean(selected));

  const { filling, trail, stopFilling } = useEdgeFill(presentation.phase, stroke);

  const { stroke: restStroke, strokeWidth: restWidth } = restPaint(
    trail,
    resting,
    presentation,
  );
  // The only line of a new workflow shows its plus unasked: that is where the
  // first step goes.
  const realEdges = useContext(RealEdgesContext);
  const onlyLine = useStore((state) => (realEdges ?? state.edges).length === 1);

  const addOnLine = useContext(InsertOnEdgeContext);
  const onStepAdd =
    addOnLine === null
      ? undefined
      : (event: React.MouseEvent<HTMLElement>) => {
          event.stopPropagation();
          const key = event.currentTarget.getBoundingClientRect();
          addOnLine(id, key);
        };

  const onEdgeDelete = (event: React.MouseEvent) => {
    event.stopPropagation();
    deleteElements({ edges: [{ id }] });
  };

  return (
    <>
      <BaseEdge
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          ...style,
          stroke: restStroke,
          strokeWidth: restWidth,
          strokeDasharray: presentation.dash,
        }}
      />

      <EdgeFill
        path={edgePath}
        stroke={stroke}
        presentation={presentation}
        filling={filling}
        stopFilling={stopFilling}
      />

      {/*
        The edge's pointer surface. ReactFlow draws its own 20px interaction
        path inside `BaseEdge`, but the delete key lives in a portal at the
        midpoint and cannot see the edge group's `:hover`. This path gives the
        whole length a hover target the component itself owns, so the key can
        reveal from anywhere along the edge rather than only at its own spot.
        It paints nothing and lets the click bubble to the edge group, so
        selection still works.
      */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        style={{ pointerEvents: "stroke" }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />

      <EdgeKeys
        id={id}
        labelX={labelX}
        labelY={labelY}
        show={hovered || Boolean(selected)}
        showAdd={hovered || Boolean(selected) || onlyLine}
        onAdd={onStepAdd}
        onDelete={onEdgeDelete}
      />
    </>
  );
}

export default memo(CustomEdge);
