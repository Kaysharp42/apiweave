import React from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "../Button";
import { ErrorBoundary } from "../../molecules/ErrorBoundary";

/**
 * A render error inside one node must not take the canvas with it.
 *
 * Without a boundary, React unmounts the whole tree from the nearest one it
 * finds — and the nearest one is above the canvas, so a single malformed
 * `config` on a single node blanks the workflow the user was looking at and
 * loses the viewport, the selection and any unsaved edit in a modal. Which is
 * the worst possible response to the least serious class of bug: the graph is
 * fine, the file is fine, one tile could not draw itself.
 *
 * So the boundary goes per node, at the `nodeTypes` map, and the failure is
 * drawn where the node was. The rest of the canvas never hears about it.
 *
 * Retry is a real affordance, not decoration: most of what reaches here is a
 * throw on data that a later live update or a reload replaces, so clearing the
 * error and re-rendering usually works. It is also the only escape — React
 * boundaries do not reset themselves.
 */

/** The failure drawn where the node was. */
function NodeFailure({
  nodeType,
  error,
  retry,
}: {
  nodeType: string;
  error: Error;
  retry: () => void;
}): React.ReactElement {
  return (
    <div
      // `nodrag` so the retry button is clickable: without it React Flow
      // claims the pointerdown for a node drag and the click never lands.
      className="nodrag flex min-w-[180px] max-w-node flex-col gap-2 rounded-node border border-status-error/60 bg-surface-raised p-3 shadow-node-raised"
      role="alert"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle
          className="h-4 w-4 shrink-0 text-status-error"
          aria-hidden="true"
        />
        <span className="text-xs font-medium text-text-primary">
          {nodeType} failed to render
        </span>
      </div>
      <p className="wrap-break-word rounded-node-ctl bg-well px-2 py-1.5 font-mono text-2xs leading-snug text-text-secondary shadow-inset">
        {error.message}
      </p>
      <Button
        size="xs"
        variant="secondary"
        className="nodrag self-start"
        icon={<RotateCw className="h-3.5 w-3.5" aria-hidden="true" />}
        onClick={(event) => {
          event.stopPropagation();
          retry();
        }}
      >
        Retry
      </Button>
    </div>
  );
}

/**
 * Wrap a node component so it cannot break the canvas. Applied once, in the
 * `nodeTypes` map, so a new node kind is covered by being registered.
 */
export function withNodeBoundary<P extends { id: string }>(
  Node: React.ComponentType<P>,
  nodeType: string,
): React.ComponentType<P> {
  const Wrapped = (props: P): React.ReactElement => (
    <ErrorBoundary
      name={`node ${props.id} (${nodeType})`}
      fallback={(error, retry) => (
        <NodeFailure nodeType={nodeType} error={error} retry={retry} />
      )}
    >
      <Node {...props} />
    </ErrorBoundary>
  );
  Wrapped.displayName = `withNodeBoundary(${nodeType})`;
  return Wrapped;
}
