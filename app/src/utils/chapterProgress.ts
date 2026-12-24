import { isCanvasOnlyNode } from "@shared/graph/frames";
import { lanesOf } from "@shared/layout/lanes";
import { NODE_STATUS_STYLES } from "../constants/NodeStatusStyles";
import { nodeKindName } from "../constants/NodeKinds";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { ChapterCall } from "../types/ChapterCall";
import type { ChapterProgress } from "../types/ChapterProgress";
import type { NodeStatus } from "../types/NodeStatus";

/** Steps that only serve the ones around them. */
const HELPERS = new Set(["assertion", "delay", "merge", "start", "end"]);

function stepName(node: CanvasNode): string {
  return node.data.label?.trim() || nodeKindName(node.type ?? "");
}

/** A URL's path, with `{{variables.orderId}}` as `{orderId}`. */
function pathOf(url: string): string {
  return url
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "")
    // What a URL opens with is nearly always a base address.
    .replace(/^\{\{[^}]*\}\}/, "")
    .replace(/\{\{(?:[^}]*\.)?\s*([^}.]+?)\s*\}\}/g, "{$1}")
    .split(/[?#]/)[0]!;
}

function callOf(node: CanvasNode): ChapterCall {
  const { url, method } = node.data.config ?? {};
  const name = stepName(node);
  const path = typeof url === "string" ? pathOf(url) : "";
  if (path === "" || name.includes(path)) return { name, target: "" };
  return { name, target: node.type === "http-request" && typeof method === "string" ? `${method} ${path}` : path };
}

function callsOf(steps: readonly CanvasNode[]): ChapterCall[] {
  const doing = steps.filter((step) => !HELPERS.has(step.type ?? ""));
  const calls = (doing.length > 0 ? doing : steps).map(callOf);
  return [...new Map(calls.map((call) => [`${call.name}\n${call.target}`, call])).values()];
}

function statusOf({ data }: CanvasNode): NodeStatus {
  const status = data.executionStatus ?? "";
  return status in NODE_STATUS_STYLES ? (status as NodeStatus) : "idle";
}

type ChapterEdge = Pick<CanvasEdge, "source" | "target" | "sourceHandle">;

/**
 * The steps this run will not reach: idle, with every edge into them left behind
 * by an assertion that passed. The runner leaves such a step without a status.
 * `steps` are in the order they run, so what leads to a step is settled first.
 */
function untakenSteps(steps: readonly CanvasNode[], edges: readonly ChapterEdge[]): ReadonlySet<string> {
  const passed = new Set(steps.filter((step) => statusOf(step) === "success").map(({ id }) => id));
  const incoming = new Map<string, ChapterEdge[]>(steps.map(({ id }) => [id, []]));
  for (const edge of edges) incoming.get(edge.target)?.push(edge);
  const untaken = new Set<string>();
  for (const step of steps) {
    const into = incoming.get(step.id)!;
    const isLeft = ({ source, sourceHandle }: ChapterEdge): boolean =>
      untaken.has(source) || (sourceHandle === "fail" && passed.has(source));
    if (statusOf(step) === "idle" && into.length > 0 && into.every(isLeft)) untaken.add(step.id);
  }
  return untaken;
}

/** One summary of a chapter's members, and the edges between them, for its card. */
export function chapterProgress(
  members: readonly CanvasNode[],
  edges: readonly ChapterEdge[],
): ChapterProgress {
  const byId = new Map(members.filter((node) => !isCanvasOnlyNode(node)).map((node) => [node.id, node]));
  const steps = lanesOf([...byId.keys()], edges, () => false)
    .flatMap((lane) => lane.blocks.flat())
    .map((id) => byId.get(id)!);
  const having = (...statuses: string[]): CanvasNode[] =>
    steps.filter((step) => statuses.includes(step.data.executionStatus ?? ""));
  const failed = having("error")[0];
  const passed = having("success", "warning").length;
  // Neither ran nor will: a cancel cut it short, or the run went another way.
  const passedOver = having("skipped").length + untakenSteps(steps, edges).size;

  return {
    total: steps.length,
    done: passed + having("error").length + passedOver,
    // Success needs every step accounted for: between two steps of a live run
    // nothing is running, and the rest has not passed yet.
    status: failed
      ? "error"
      : having("running").length > 0
        ? "running"
        : passed > 0 && passed + passedOver === steps.length
          ? "success"
          : "idle",
    steps: steps.map((step) => ({ status: statusOf(step), isCall: !HELPERS.has(step.type ?? "") })),
    calls: callsOf(steps),
    failedStep: failed ? { id: failed.id, name: stepName(failed) } : null,
  };
}
