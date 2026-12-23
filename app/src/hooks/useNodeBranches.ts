import { useMemo } from "react";
import { useStore, type ReactFlowState } from "@xyflow/react";
import { shallow } from "zustand/shallow";
import type { BranchInfo } from "../types/BranchInfo";

/** How many edges leave this node. A primitive, so the node re-renders only when it changes. */
export function useOutgoingBranchCount(nodeId: string): number {
  return useStore(
    (state: ReactFlowState) =>
      state.connectionLookup.get(`${nodeId}-source`)?.size ?? 0,
  );
}

/**
 * The edges entering a merge node, as `prev[n]` branches. The selector returns a flat
 * array of strings, compared shallowly, so the node re-renders only when a source,
 * a source label or an edge label actually changes — not on every drag.
 */
export function useIncomingBranches(nodeId: string): BranchInfo[] {
  const flat = useStore((state: ReactFlowState) => {
    const out: string[] = [];
    for (const connection of state.connectionLookup
      .get(`${nodeId}-target`)
      ?.values() ?? []) {
      const edgeLabel = state.edgeLookup.get(connection.edgeId)?.label;
      const sourceData = state.nodeLookup.get(connection.source)?.internals
        .userNode.data;
      const sourceLabel = sourceData?.label;
      out.push(
        connection.source,
        typeof sourceLabel === "string" && sourceLabel
          ? sourceLabel
          : connection.source,
        typeof edgeLabel === "string" ? edgeLabel : "",
      );
    }
    return out;
  }, shallow);

  return useMemo(() => {
    const branches: BranchInfo[] = [];
    for (let i = 0; i < flat.length; i += 3) {
      const index = i / 3;
      branches.push({
        index,
        nodeId: flat[i]!,
        label: flat[i + 1]!,
        edgeLabel: flat[i + 2] || `Branch ${index}`,
      });
    }
    return branches;
  }, [flat]);
}
