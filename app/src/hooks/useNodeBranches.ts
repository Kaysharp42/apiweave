import { useContext, useMemo } from "react";
import { useStore, type ReactFlowState } from "@xyflow/react";
import { shallow } from "zustand/shallow";
import { RealEdgesContext } from "../contexts/RealEdgesContext";
import type { BranchInfo } from "../types/BranchInfo";

/** How many edges leave this node. A primitive, so the node re-renders only when it changes. */
export function useOutgoingBranchCount(nodeId: string): number {
  const real = useContext(RealEdgesContext);
  return useStore(
    (state: ReactFlowState) =>
      real?.filter((edge) => edge.source === nodeId).length ??
      state.connectionLookup.get(`${nodeId}-source`)?.size ??
      0,
  );
}

/**
 * The edges entering a merge node, as `prev[n]` branches. The selector returns a flat
 * array of strings, compared shallowly, so the node re-renders only when a source,
 * a source label or an edge label actually changes — not on every drag.
 */
export function useIncomingBranches(nodeId: string): BranchInfo[] {
  const real = useContext(RealEdgesContext);
  const flat = useStore((state: ReactFlowState) => {
    const incoming = real
      ? real.filter((edge) => edge.target === nodeId)
      : [...(state.connectionLookup.get(`${nodeId}-target`)?.values() ?? [])].map((connection) => ({
          source: connection.source,
          label: state.edgeLookup.get(connection.edgeId)?.label,
        }));
    const out: string[] = [];
    for (const { source, label } of incoming) {
      const sourceData = state.nodeLookup.get(source)?.internals.userNode.data;
      const sourceLabel = sourceData?.label;
      out.push(
        source,
        typeof sourceLabel === "string" && sourceLabel ? sourceLabel : source,
        typeof label === "string" ? label : "",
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
