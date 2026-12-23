import type { BrowserRerecordScope } from "@shared/types/BrowserRerecordScope";
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus";
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep";
import { BrowserRerecordScopeSchema } from "@shared/zod-schemas/BrowserRerecordScopeSchema";
import type { CanvasGraph } from "../types/CanvasGraph";
import type { CanvasNode } from "../types/CanvasNode";
import type { RecordingPlacement } from "../types/RecordingPlacement";
import { isFrameNode } from "./canvasGroups";
import { isRecordingFrame, placeRecordedStep, recordingFrameId } from "./recordedSteps";
import { canRecordAfter, removeStepsFrom, rerecordScope } from "./stepReplay";

interface PlacementInput {
  readonly graph: CanvasGraph;
  readonly recordingId: string;
  readonly operation: BrowserRecordingStatus["operation"];
  readonly nodeId: string | null;
  readonly anchorId: string | null;
  readonly frameId: string | null;
  readonly rerecordScope: BrowserRerecordScope | null;
  readonly frameLabel: string;
  readonly steps: readonly RecordedBrowserStep[];
  readonly placedSteps: readonly RecordedBrowserStep[];
  readonly acknowledgedStepIds: readonly string[];
}

interface ConflictPlan {
  readonly kind: "conflict";
  readonly reason: string;
}

interface PlacedPlan {
  readonly kind: "placed";
  readonly graph: CanvasGraph;
  readonly changed: boolean;
  readonly placed: readonly RecordedBrowserStep[];
  readonly derived: { readonly anchorId: string; readonly frameId: string | null } | null;
}

type PlacementPlan = ConflictPlan | PlacedPlan;

/** The recording's steps whose latest object is not the one a previous placement put on the canvas. */
export function pendingRecordedSteps(
  steps: readonly RecordedBrowserStep[],
  placedSteps: readonly RecordedBrowserStep[],
): RecordedBrowserStep[] {
  const placedById = new Map(placedSteps.map((entry) => [entry.stepId, entry] as const));
  return steps.filter((step) => placedById.get(step.stepId) !== step);
}

const conflict = (reason: string): ConflictPlan => ({ kind: "conflict", reason });

/** Recording step IDs in first-arrival order, exact and unique, acknowledged IDs first. */
function orderedRecordingIds(
  steps: readonly RecordedBrowserStep[],
  acknowledgedStepIds: readonly string[],
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of [...acknowledgedStepIds, ...steps.map((step) => step.stepId)]) {
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  return ordered;
}

function nodesById(nodes: readonly CanvasNode[]): {
  byId: Map<string, CanvasNode>;
  duplicates: Set<string>;
} {
  const byId = new Map<string, CanvasNode>();
  const duplicates = new Set<string>();
  for (const node of nodes) {
    if (byId.has(node.id)) duplicates.add(node.id);
    byId.set(node.id, node);
  }
  return { byId, duplicates };
}

interface RecordedChain {
  readonly ids: string[];
  readonly deletionProven: boolean;
  readonly conflict: ConflictPlan | null;
}

function recordedNodeConflict(
  orderedIds: readonly string[],
  byId: ReadonlyMap<string, CanvasNode>,
  duplicates: ReadonlySet<string>,
): ConflictPlan | null {
  for (const id of orderedIds) {
    if (duplicates.has(id)) return conflict("duplicate-node");
    const node = byId.get(id);
    if (node !== undefined && node.type !== "browser") {
      return conflict("non-browser-collision");
    }
  }
  return null;
}

/**
 * Resolve the exact recorded IDs currently on the canvas, in recording order.
 * A missing acknowledged or previously placed ID is a user deletion: skip it
 * and keep the remaining exact tail. A missing unproven ID with a later
 * recorded ID present is ambiguous. User-inserted nodes between recorded steps
 * and gaps left by deletions are not part of this membership test.
 */
function resolveRecordedChain(
  input: PlacementInput,
  orderedIds: readonly string[],
  byId: ReadonlyMap<string, CanvasNode>,
  duplicates: ReadonlySet<string>,
): RecordedChain {
  const nodeConflict = recordedNodeConflict(orderedIds, byId, duplicates);
  if (nodeConflict !== null) return { ids: [], deletionProven: false, conflict: nodeConflict };
  const acknowledged = new Set(input.acknowledgedStepIds);
  const placed = new Set(input.placedSteps.map((step) => step.stepId));
  const ids: string[] = [];
  let sawUnprovenMissing = false;
  let deletionProven = false;
  for (const id of orderedIds) {
    if (byId.has(id)) {
      if (sawUnprovenMissing) {
        return { ids: [], deletionProven: false, conflict: conflict("ambiguous-chain") };
      }
      ids.push(id);
      continue;
    }
    if (acknowledged.has(id) || placed.has(id)) deletionProven = true;
    else sawUnprovenMissing = true;
  }
  return { ids, deletionProven, conflict: null };
}

function tailNode(
  ids: readonly string[],
  byId: ReadonlyMap<string, CanvasNode>,
): CanvasNode | undefined {
  const id = ids.at(-1);
  return id === undefined ? undefined : byId.get(id);
}

type FrameStatus = "usable" | "missing" | "collision";

function frameStatus(byId: ReadonlyMap<string, CanvasNode>, id: string): FrameStatus {
  const node = byId.get(id);
  if (node === undefined) return "missing";
  return isRecordingFrame(node) ? "usable" : "collision";
}

/**
 * The recording frame the pending steps go in. An existing recording step's
 * frame wins, then the derived frame once a re-record restored one, else the
 * frame named after this recording is created or reused.
 */
function resolveRecordingFrame(
  byId: ReadonlyMap<string, CanvasNode>,
  recordingId: string,
  derivedFrameId: string | null,
  tail: CanvasNode | undefined,
): { readonly frameId: string | null; readonly reason: string | null } {
  const tailFrame = tail?.parentId;
  if (tailFrame !== undefined && frameStatus(byId, tailFrame) === "usable") {
    return { frameId: tailFrame, reason: null };
  }
  if (derivedFrameId !== null) {
    const status = frameStatus(byId, derivedFrameId);
    if (status === "collision") return { frameId: null, reason: "frame-collision" };
    if (status === "usable") return { frameId: derivedFrameId, reason: null };
  }
  const fallback = recordingFrameId(recordingId);
  if (frameStatus(byId, fallback) === "collision") {
    return { frameId: null, reason: "frame-collision" };
  }
  return { frameId: fallback, reason: null };
}

function placementFor(
  input: PlacementInput,
  graph: CanvasGraph,
  byId: ReadonlyMap<string, CanvasNode>,
  anchorId: string,
  derivedFrameId: string | null,
  tail: CanvasNode | undefined,
): RecordingPlacement | ConflictPlan {
  const frame = resolveRecordingFrame(byId, input.recordingId, derivedFrameId, tail);
  if (frame.frameId === null) return conflict(frame.reason ?? "frame-collision");
  const frameNode = graph.nodes.find((node) => node.id === frame.frameId);
  if (frameNode !== undefined && !isRecordingFrame(frameNode)) return conflict("frame-collision");
  return { anchorId, frameId: frame.frameId, frameLabel: input.frameLabel };
}

interface AppliedSteps {
  readonly graph: CanvasGraph;
  readonly changed: boolean;
  readonly placed: RecordedBrowserStep[];
}

/**
 * Apply pending steps in recording order. Present nodes are updated in place;
 * a new step is inserted after the last surviving step of the recorded chain,
 * not after whichever step happened to be updated most recently. Absent
 * acknowledged or previously-placed steps are never resurrected.
 */
function applyRecordedSteps(
  graph: CanvasGraph,
  orderedIds: readonly string[],
  pendingById: ReadonlyMap<string, RecordedBrowserStep>,
  placement: RecordingPlacement,
  acknowledged: ReadonlySet<string>,
  placedSteps: readonly RecordedBrowserStep[],
): AppliedSteps {
  const initiallyPlaced = new Set(placedSteps.map((step) => step.stepId));
  const inserted: string[] = [];
  const placed = [...placedSteps];
  const placedIndex = new Map(placed.map((step, index) => [step.stepId, index] as const));
  let current = graph;
  let changed = false;

  for (const id of orderedIds) {
    const pending = pendingById.get(id);
    const present = current.nodes.some((node) => node.id === id);
    if (pending !== undefined) {
      if (present) {
        current = placeRecordedStep(current, pending, placement, [...inserted, id]);
        changed = true;
      } else if (!acknowledged.has(id) && !initiallyPlaced.has(id)) {
        current = placeRecordedStep(current, pending, placement, inserted);
        changed = true;
      }
      const index = placedIndex.get(id);
      if (index === undefined) {
        placedIndex.set(id, placed.length);
        placed.push(pending);
      } else {
        placed[index] = pending;
      }
    }
    inserted.push(id);
  }
  return { graph: current, changed, placed };
}

function applyForInput(
  input: PlacementInput,
  graph: CanvasGraph,
  orderedIds: readonly string[],
  pendingById: ReadonlyMap<string, RecordedBrowserStep>,
  placement: RecordingPlacement,
): AppliedSteps {
  return applyRecordedSteps(
    graph,
    orderedIds,
    pendingById,
    placement,
    new Set(input.acknowledgedStepIds),
    input.placedSteps,
  );
}

function ordinaryRecordAnchor(
  input: PlacementInput,
  byId: ReadonlyMap<string, CanvasNode>,
): string | ConflictPlan {
  if (input.anchorId === null) return conflict("missing-anchor");
  const anchor = byId.get(input.anchorId);
  if (anchor === undefined || isFrameNode(anchor)) return conflict("missing-anchor");
  return input.anchorId;
}

function recordAfterAnchor(
  input: PlacementInput,
  byId: ReadonlyMap<string, CanvasNode>,
  hasTail: boolean,
): string | ConflictPlan {
  if (input.nodeId === null || !byId.has(input.nodeId)) return conflict("missing-target");
  if (input.anchorId !== null && input.anchorId !== input.nodeId) return conflict("invalid-record-after");
  if (!hasTail && !canRecordAfter(input.graph, input.nodeId)) return conflict("invalid-record-after");
  return input.nodeId;
}

function planOrdinary(
  input: PlacementInput,
  orderedIds: readonly string[],
  pendingById: ReadonlyMap<string, RecordedBrowserStep>,
  byId: ReadonlyMap<string, CanvasNode>,
  duplicates: ReadonlySet<string>,
): PlacementPlan {
  const chain = resolveRecordedChain(input, orderedIds, byId, duplicates);
  if (chain.conflict !== null) return chain.conflict;
  const anchorId =
    input.operation === "record-after"
      ? recordAfterAnchor(input, byId, chain.ids.length > 0)
      : ordinaryRecordAnchor(input, byId);
  if (typeof anchorId !== "string") return anchorId;
  const placement = placementFor(
    input,
    input.graph,
    byId,
    anchorId,
    input.frameId,
    tailNode(chain.ids, byId),
  );
  if ("kind" in placement) return placement;
  const applied = applyForInput(input, input.graph, orderedIds, pendingById, placement);
  return {
    kind: "placed",
    graph: applied.graph,
    changed: applied.changed,
    placed: applied.placed,
    derived: null,
  };
}

function validScope(scope: BrowserRerecordScope | null): scope is BrowserRerecordScope {
  return scope !== null && BrowserRerecordScopeSchema.safeParse(scope).success;
}

function sameScope(
  current: BrowserRerecordScope | null,
  expected: BrowserRerecordScope,
): boolean {
  if (current === null) return false;
  if (current.predecessorId !== expected.predecessorId) return false;
  if (current.successorId !== expected.successorId) return false;
  if (current.frameId !== expected.frameId) return false;
  if (current.digest !== expected.digest) return false;
  if (current.replacedIds.length !== expected.replacedIds.length) return false;
  return current.replacedIds.every((id, index) => id === expected.replacedIds[index]);
}

function planRerecordContinuation(
  input: PlacementInput,
  orderedIds: readonly string[],
  pendingById: ReadonlyMap<string, RecordedBrowserStep>,
  chain: RecordedChain,
  byId: ReadonlyMap<string, CanvasNode>,
  scope: BrowserRerecordScope,
): PlacementPlan {
  if (chain.ids.length === 0 && !chain.deletionProven) return conflict("missing-target");
  if (scope.replacedIds.some((id) => byId.has(id))) return conflict("original-and-replacement");
  if (!byId.has(scope.predecessorId)) return conflict("missing-predecessor");
  const placement = placementFor(
    input,
    input.graph,
    byId,
    scope.predecessorId,
    scope.frameId,
    tailNode(chain.ids, byId),
  );
  if ("kind" in placement) return placement;
  const applied = applyForInput(input, input.graph, orderedIds, pendingById, placement);
  const derived =
    input.anchorId === scope.predecessorId && input.frameId === scope.frameId
      ? null
      : { anchorId: scope.predecessorId, frameId: scope.frameId };
  return {
    kind: "placed",
    graph: applied.graph,
    changed: applied.changed,
    placed: applied.placed,
    derived,
  };
}

async function planRerecordReplacement(
  input: PlacementInput,
  nodeId: string,
  orderedIds: readonly string[],
  pendingById: ReadonlyMap<string, RecordedBrowserStep>,
  byId: ReadonlyMap<string, CanvasNode>,
  scope: BrowserRerecordScope,
): Promise<PlacementPlan> {
  // A destructive replacement may only start from the original, intact chain
  // before this recording has ever placed (or saved) a step. An intentional
  // Undo leaves derived placement evidence, so it cannot trigger a reapply.
  if (
    input.acknowledgedStepIds.length > 0 ||
    input.placedSteps.length > 0 ||
    input.anchorId !== null
  ) {
    return conflict("destructive-replay-blocked");
  }
  // Compare the exact scope immediately before removing anything. The caller
  // guards graph and store identities across this await and discards stale plans.
  const currentScope = await rerecordScope(input.graph, nodeId);
  if (!sameScope(currentScope, scope)) return conflict("scope-changed");
  const removed = removeStepsFrom(input.graph, nodeId);
  if (removed === null) return conflict("scope-changed");
  const placement = placementFor(input, removed.graph, byId, removed.anchorId, removed.frameId, undefined);
  if ("kind" in placement) return placement;
  const applied = applyForInput(input, removed.graph, orderedIds, pendingById, placement);
  return {
    kind: "placed",
    graph: applied.graph,
    changed: true,
    placed: applied.placed,
    derived: { anchorId: removed.anchorId, frameId: removed.frameId },
  };
}

async function planRerecord(
  input: PlacementInput,
  orderedIds: readonly string[],
  pendingById: ReadonlyMap<string, RecordedBrowserStep>,
  byId: ReadonlyMap<string, CanvasNode>,
  duplicates: ReadonlySet<string>,
): Promise<PlacementPlan> {
  const scope = input.rerecordScope;
  if (!validScope(scope)) return conflict("missing-scope");
  const nodeId = input.nodeId;
  if (nodeId === null) return conflict("missing-target");
  const chain = resolveRecordedChain(input, orderedIds, byId, duplicates);
  if (chain.conflict !== null) return chain.conflict;
  const targetExists = byId.has(nodeId);
  if (targetExists && chain.ids.length > 0) return conflict("original-and-replacement");
  if (!targetExists) {
    return planRerecordContinuation(input, orderedIds, pendingById, chain, byId, scope);
  }
  return planRerecordReplacement(input, nodeId, orderedIds, pendingById, byId, scope);
}

/**
 * Resolve where a recording's pending steps go against the current graph.
 * Ordinary and record-after placements only use the stored anchor; re-record
 * placements either continue the exact surviving prefix or remove the exact
 * original chain once. Anything else is a conflict that changes nothing.
 */
export async function planRecordingPlacement(input: PlacementInput): Promise<PlacementPlan> {
  const pending = pendingRecordedSteps(input.steps, input.placedSteps);
  if (pending.length === 0) {
    return {
      kind: "placed",
      graph: input.graph,
      changed: false,
      placed: [...input.placedSteps],
      derived: null,
    };
  }
  const orderedIds = orderedRecordingIds(input.steps, input.acknowledgedStepIds);
  const pendingById = new Map(pending.map((step) => [step.stepId, step] as const));
  const { byId, duplicates } = nodesById(input.graph.nodes);
  if (input.operation === "rerecord") {
    return planRerecord(input, orderedIds, pendingById, byId, duplicates);
  }
  return planOrdinary(input, orderedIds, pendingById, byId, duplicates);
}
