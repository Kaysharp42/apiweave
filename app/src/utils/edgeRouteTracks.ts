import type { CanvasEdge } from "../types/CanvasEdge";
import type { RoutedEdge } from "../types/RoutedEdge";
import { RUN_CLEAR } from "./edgeRouteLines";

/** Between runs side by side. */
const SPREAD = 10;
/** The free width around a vertical line that its tracks may take. */
const UPRIGHT_ROOM = 2 * RUN_CLEAR;

/** One straight stretch of a route: `route[index]` is the line it lies on. */
interface Run {
  route: number[];
  index: number;
  from: number;
  to: number;
  bundle: string;
}

/** The runs of one bundle on a line, which are drawn as one. */
interface Trunk {
  bundle: string;
  from: number;
  to: number;
  runs: Run[];
}

/**
 * Each edge joins the fan-out of its source or the join into its target,
 * whichever is busier, so that either reads as one trunk with branches.
 */
function bundlesOf(edges: readonly CanvasEdge[]): Map<string, string> {
  const counts = new Map<string, number>();
  const count = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const { source, target } of edges) {
    count(`out:${source}`);
    count(`in:${target}`);
  }
  return new Map(
    edges.map(({ id, source, target }) => {
      const [out, into] = [`out:${source}`, `in:${target}`];
      return [id, counts.get(into)! > counts.get(out)! ? into : out];
    }),
  );
}

/** The stretches of a route, each with the line it lies on. */
function runsOf(
  { route, heights: [sourceY, targetY] }: RoutedEdge,
  bundle: string,
): [line: string, run: Run][] {
  return route.map((at, index) => {
    const level = index % 2 === 1;
    const ends = level
      ? [route[index - 1]!, route[index + 1]!]
      : [route[index - 1] ?? sourceY, route[index + 1] ?? targetY];
    const [from, to] = [Math.min(...ends), Math.max(...ends)];
    return [`${level ? "y" : "x"}:${at}`, { route, index, from, to, bundle }];
  });
}

const byPlace = (a: Trunk, b: Trunk) =>
  a.from - b.from || a.to - b.to || a.bundle.localeCompare(b.bundle);

/** The runs of one line as trunks, by where they start. */
function trunksOf(runs: readonly Run[]): Trunk[] {
  const open = new Map<string, Trunk>();
  const trunks: Trunk[] = [];
  for (const run of [...runs].sort((a, b) => a.from - b.from)) {
    const { bundle, from, to } = run;
    const trunk = open.get(bundle);
    if (trunk && from <= trunk.to) {
      trunk.to = Math.max(trunk.to, to);
      trunk.runs.push(run);
    } else {
      const next = { bundle, from, to, runs: [run] };
      open.set(bundle, next);
      trunks.push(next);
    }
  }
  return trunks.sort(byPlace);
}

/** Trunks that overlap one another, directly or through others. */
function clustersOf(trunks: readonly Trunk[]): Trunk[][] {
  const clusters: Trunk[][] = [];
  let end = -Infinity;
  for (const trunk of trunks) {
    if (trunk.from < end) clusters.at(-1)!.push(trunk);
    else clusters.push([trunk]);
    end = Math.max(end, trunk.to);
  }
  return clusters;
}

/** Move each trunk of a cluster onto the first track free along its length. */
function spreadCluster(trunks: readonly Trunk[], room: number): void {
  const ends: number[] = [];
  const placed = trunks.map((trunk) => {
    const free = ends.findIndex((end) => end <= trunk.from);
    const track = free < 0 ? ends.length : free;
    ends[track] = trunk.to;
    return { trunk, track };
  });
  const step = Math.min(SPREAD, room / ends.length);
  for (const { trunk, track } of placed) {
    const offset = (track - (ends.length - 1) / 2) * step;
    for (const { route, index } of trunk.runs) route[index]! += offset;
  }
}

/**
 * Keep the runs of different bundles from being drawn on top of each other.
 * `rooms` is the free height around each level line.
 */
export function spreadRoutes(
  routed: readonly RoutedEdge[],
  rooms: ReadonlyMap<number, number>,
): void {
  const bundles = bundlesOf(routed.map(({ edge }) => edge));
  const lines = new Map<string, Run[]>();
  for (const item of routed) {
    for (const [line, run] of runsOf(item, bundles.get(item.edge.id)!)) {
      const runs = lines.get(line);
      if (runs) runs.push(run);
      else lines.set(line, [run]);
    }
  }
  for (const [line, runs] of lines) {
    const room = line.startsWith("y")
      ? rooms.get(Number(line.slice(2)))!
      : UPRIGHT_ROOM;
    for (const cluster of clustersOf(trunksOf(runs))) spreadCluster(cluster, room);
  }
}
