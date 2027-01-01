import { createContext, useContext, type ReactNode } from "react";

const NO_OUTPUT = (): unknown => undefined;

const NodeOutputsContext = createContext<((nodeId: string) => unknown) | null>(
  null,
);

/** Lets a canvas node read another node's last result, as the node editor does. */
export function NodeOutputsProvider({
  getNodeOutput,
  children,
}: {
  getNodeOutput: (nodeId: string) => unknown;
  children: ReactNode;
}) {
  return (
    <NodeOutputsContext.Provider value={getNodeOutput}>
      {children}
    </NodeOutputsContext.Provider>
  );
}

export function useNodeOutputs(): (nodeId: string) => unknown {
  return useContext(NodeOutputsContext) ?? NO_OUTPUT;
}
