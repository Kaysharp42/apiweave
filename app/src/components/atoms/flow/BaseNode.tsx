import React, { useCallback, useId, useRef } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Loader2,
  Minus,
  MoreHorizontal,
  RotateCw,
  X,
} from "lucide-react";
import { IconButton } from "../IconButton";
import { NodeHandle } from "./NodeHandle";
import { NodeRunStrip } from "./NodeRunStrip";
import useCanvasStore from "../../../stores/CanvasStore";
import type { NodeStatus } from "../../../types/NodeStatus";
import type { BaseNodeProps } from "../../../types/BaseNodeProps";

/**
 * The node slab — the shared shell behind every canvas node.
 *
 * Quiet at rest, informative in motion (DESIGN.md §7). An idle node is a soft
 * slab carrying an icon tile, a title, and one muted rest line; it has no glow,
 * no ring and no animation, which is what bounds glow cost by run concurrency
 * rather than node count. A running node is the brightest thing on the canvas.
 *
 * Status is drawn **once**: a single 16px affordance plus the border and glow
 * that state implies. Not a badge and a dot and an icon.
 */

interface StatusPresentation {
  /** Border colour. color-mix against the status token so both themes are right. */
  border: string;
  /** Glow shadow token for the glow layer, or null for a flat state. */
  glow: string | null;
  /** Animation applied to the glow layer. */
  glowMotion: string;
  /** Base opacity of the glow layer, before any animation. */
  glowRest: string;
  affordance: React.ReactNode;
  ariaLabel: string;
  /** Socket colour for the outgoing edge, so handle and edge agree. Null keeps the resting socket. */
  handleColor: string | null;
  /**
   * Slab background. Light mode cannot express state as luminance, so it takes
   * a 6% body tint instead; dark mode has the glow and stays neutral.
   */
  surface: string;
}

const AFFORDANCE_CLASS = "w-4 h-4 shrink-0";

const statusConfig: Record<NodeStatus, StatusPresentation> = {
  idle: {
    border: "border-border dark:border-border-dark",
    glow: null,
    glowMotion: "",
    glowRest: "",
    affordance: (
      <Circle
        className={`${AFFORDANCE_CLASS} text-(--aw-node-text-muted)`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Idle",
    surface: "bg-surface-raised dark:bg-surface-dark-raised",
    handleColor: null,
  },
  running: {
    border: "border-[color-mix(in_srgb,var(--aw-status-running)_70%,transparent)]",
    glow: "shadow-glow-running",
    // Opacity on a dedicated layer — never box-shadow on the node itself.
    glowMotion: "animate-node-breathe motion-reduce:animate-none",
    glowRest: "opacity-100",
    affordance: (
      <Loader2
        className={`${AFFORDANCE_CLASS} animate-spin motion-reduce:animate-none text-(--aw-status-running)`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Running",
    surface: "bg-[color-mix(in_srgb,var(--aw-status-running)_6%,var(--aw-surface-raised))] dark:bg-surface-dark-raised",
    handleColor: "var(--aw-status-running)",
  },
  success: {
    border: "border-[color-mix(in_srgb,var(--aw-status-success)_40%,transparent)]",
    glow: "shadow-glow-success",
    // Success settles: the layer starts hidden and the animation drives 1 → 0
    // over 600ms. Under reduced motion the animation is off and the resting
    // opacity-0 leaves a calm, unlit node — which is the correct end state.
    glowMotion: "animate-node-settle motion-reduce:animate-none",
    glowRest: "opacity-0",
    affordance: (
      <Check
        className={`${AFFORDANCE_CLASS} text-(--aw-status-success)`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Success",
    surface: "bg-[color-mix(in_srgb,var(--aw-status-success)_6%,var(--aw-surface-raised))] dark:bg-surface-dark-raised",
    handleColor: "var(--aw-status-success)",
  },
  error: {
    border: "border-[color-mix(in_srgb,var(--aw-status-error)_70%,transparent)]",
    // Failure persists. On a finished canvas the only lit thing is what broke.
    glow: "shadow-glow-error",
    glowMotion: "",
    glowRest: "opacity-100",
    affordance: (
      <X
        className={`${AFFORDANCE_CLASS} text-(--aw-status-error)`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Error",
    surface: "bg-[color-mix(in_srgb,var(--aw-status-error)_6%,var(--aw-surface-raised))] dark:bg-surface-dark-raised",
    handleColor: "var(--aw-status-error)",
  },
  warning: {
    border: "border-[color-mix(in_srgb,var(--aw-status-warning)_70%,transparent)]",
    glow: "shadow-glow-warning",
    glowMotion: "",
    glowRest: "opacity-100",
    affordance: (
      <RotateCw
        className={`${AFFORDANCE_CLASS} text-(--aw-status-warning)`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Warning",
    surface: "bg-[color-mix(in_srgb,var(--aw-status-warning)_6%,var(--aw-surface-raised))] dark:bg-surface-dark-raised",
    handleColor: "var(--aw-status-warning)",
  },
  skipped: {
    border: "border-border dark:border-border-dark",
    glow: null,
    glowMotion: "",
    glowRest: "",
    // Never a check. A skipped node did not succeed.
    affordance: (
      <Minus
        className={`${AFFORDANCE_CLASS} text-(--aw-node-text-muted)`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Skipped",
    surface: "bg-surface-raised dark:bg-surface-dark-raised",
    handleColor: null,
  },
};

/** True once the node has something to report — the run strip's precondition. */
function hasRun(status: NodeStatus): boolean {
  return status === "running" || status === "success" || status === "error" || status === "warning";
}

export function BaseNode({
  children,
  title,
  icon,
  status = "idle",
  selected = false,
  handleLeft = false,
  handleRight = false,
  extraHandles = null,
  nodeId,
  collapsible = true,
  showMenu = true,
  tileHue,
  typeChip = null,
  restLine,
  activityLine,
  resultSummary,
  metrics,
  progress = null,
  className = "",
  titleExtra = null,
}: BaseNodeProps) {
  // A node rendered without an id (tests, previews) still needs a stable key
  // for the UI-only expansion state.
  const generatedId = useId();
  const expansionKey = nodeId ?? generatedId;

  const isExpanded = useCanvasStore((state) =>
    state.expandedNodeIds.has(expansionKey),
  );
  const menuOpen = useCanvasStore(
    (state) => nodeId !== undefined && state.nodeMenu?.nodeId === nodeId,
  );

  const setIsExpanded = useCallback(
    (next: React.SetStateAction<boolean>) => {
      const store = useCanvasStore.getState();
      const current = store.expandedNodeIds.has(expansionKey);
      store.setNodeExpanded(
        expansionKey,
        typeof next === "function" ? next(current) : next,
      );
    },
    [expansionKey],
  );

  const menuOpenAtPressRef = useRef(false);

  const openNodeMenuAt = (x: number, y: number) => {
    if (!nodeId) return;
    useCanvasStore.getState().openNodeMenu({ nodeId, x, y, collapsible });
  };

  const config = statusConfig[status] ?? statusConfig.idle;
  const running = hasRun(status);

  // The kind's hue arrives as a token reference (`var(--aw-method-post)`) and
  // is wired in as a custom property on the slab, so the icon tile and the
  // 3px cap both read one value and no colour literal enters the component.
  //
  // `borderTopColor` is inline rather than a class because the status border
  // colours all four sides: which of the two wins on the top edge would
  // otherwise depend on the order Tailwind happens to emit them in.
  const slabStyle = {
    fontSize: "12px",
    ...(tileHue && {
      "--aw-node-tile-hue": tileHue,
      borderTopColor: tileHue,
    }),
  } as React.CSSProperties;

  const chip = typeChip ?? titleExtra;

  const body = (
    <>
      {running && (
        <NodeRunStrip
          status={status}
          {...(activityLine && { activityLine })}
          {...(resultSummary && { resultSummary })}
          {...(metrics && { metrics })}
          progress={progress}
        />
      )}

      {!running && status === "skipped" && (
        <div className="px-3 py-2 font-mono text-xs leading-tight text-(--aw-node-text-muted)">
          skipped
        </div>
      )}

      {/* The rest line is the collapsed node's identity. Expanded, the config
          it summarises is on screen in full, so repeating it is noise. */}
      {!running && status !== "skipped" && !isExpanded && restLine && (
        <div className="flex items-baseline gap-1.5 px-3 py-2 font-mono text-xs leading-tight">
          <span className="shrink-0 text-text-secondary dark:text-text-secondary-dark">
            {restLine.operation}
          </span>
          {restLine.argument && (
            <span
              className="truncate text-(--aw-node-text-muted)"
              title={restLine.argument}
            >
              {restLine.argument}
            </span>
          )}
        </div>
      )}

      {children && typeof children === "function"
        ? children({ isExpanded, setIsExpanded })
        : children && <div className="p-3">{children}</div>}
    </>
  );

  const hasBody =
    running ||
    status === "skipped" ||
    restLine !== undefined ||
    children !== undefined;

  return (
    <>
      {handleLeft && (
        <NodeHandle
          type={handleLeft.type ?? "target"}
          position="left"
          {...(handleLeft.id && { id: handleLeft.id })}
          {...(handleLeft.style && { style: handleLeft.style })}
        />
      )}

      {/* The wrapper exists so the glow layer sits outside the slab's
          overflow-hidden, which would otherwise clip its halo. It also carries
          the selection ring, which composes with the state glow rather than
          replacing it. */}
      <div
        // Stable contract for index.css: an expanded node grows down across its
        // neighbours, and ReactFlow's wrapper is what decides who paints on top.
        // The attribute is the hook that lifts it; see the `:has()` rule there.
        {...(isExpanded && { "data-node-expanded": "true" })}
        onContextMenu={(event) => {
          if (!(showMenu && nodeId)) return;
          event.preventDefault();
          // ReactFlow has its own node context menu; this node's menu replaces it.
          event.stopPropagation();
          openNodeMenuAt(event.clientX, event.clientY);
        }}
        className={[
          "relative rounded-node",
          selected ? "shadow-glow-select" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {config.glow && (
          <div
            // Keyed on status so a state change restarts the animation rather
            // than resuming a half-finished settle.
            key={status}
            aria-hidden="true"
            // Stable contract for tests: an idle node must have no glow layer
            // at all. Asserting on this beats asserting on shadow class names.
            data-node-glow={status}
            className={[
              "pointer-events-none absolute inset-0 rounded-node",
              config.glow,
              config.glowRest,
              config.glowMotion,
            ]
              .filter(Boolean)
              .join(" ")}
          />
        )}

        <div
          className={[
            "relative flex flex-col rounded-node border min-w-[180px] max-w-node overflow-hidden shadow-node-raised",
            config.surface,
            "transition-colors duration-aw-fast ease-aw-standard motion-reduce:transition-none",
            config.border,
            // What kind of node this is, on the one edge nothing else uses.
            // Legible at any zoom, costs no layout, and takes no width from
            // the title — which is what a method pill in the header did.
            tileHue ? "border-t-[3px]" : "",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
          style={slabStyle}
          aria-label={`Node status: ${config.ariaLabel}`}
        >
          {title && (
            <div
              className={[
                "flex items-center gap-2 px-3 py-2",
                hasBody ? "border-b border-border dark:border-border-dark" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {icon && (
                <span
                  className={[
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-node-tile",
                    tileHue
                      ? "bg-[color-mix(in_srgb,var(--aw-node-tile-hue)_12%,transparent)] text-(--aw-node-tile-hue)"
                      : "bg-surface-overlay dark:bg-surface-dark-overlay text-text-secondary dark:text-text-secondary-dark",
                  ].join(" ")}
                >
                  {icon}
                </span>
              )}

              <span
                className="flex-1 truncate text-heading font-semibold leading-tight tracking-[-0.01em] text-text-primary dark:text-text-primary-dark"
                title={title}
              >
                {title}
              </span>

              {chip}

              <span className="flex shrink-0 items-center">
                {config.affordance}
              </span>

              {showMenu && nodeId && (
                <IconButton
                  size="xs"
                  variant="ghost"
                  className="nodrag"
                  title="Node actions"
                  aria-label="Node actions"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  // The open menu closes itself on any outside mousedown, which
                  // lands before this click. Remember whether the press began
                  // on an open menu so the click closes it rather than
                  // reopening it — without hiding the press from other
                  // popovers that also need to close.
                  onMouseDown={() => {
                    menuOpenAtPressRef.current = menuOpen;
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    const wasOpen = menuOpen || menuOpenAtPressRef.current;
                    menuOpenAtPressRef.current = false;
                    if (wasOpen) {
                      useCanvasStore.getState().closeNodeMenu();
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    openNodeMenuAt(rect.left, rect.bottom + 4);
                  }}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </IconButton>
              )}

              {collapsible && (
                <button
                  type="button"
                  onClick={() => setIsExpanded(!isExpanded)}
                  className="p-1 rounded-node-ctl border-none bg-transparent text-text-secondary dark:text-text-secondary-dark hover:text-text-primary dark:hover:text-text-primary-dark hover:bg-surface-overlay dark:hover:bg-surface-dark-overlay nodrag focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset) cursor-pointer transition-colors motion-reduce:transition-none"
                  style={{ WebkitTapHighlightColor: "transparent" }}
                  aria-expanded={isExpanded}
                  title={isExpanded ? "Collapse" : "Expand"}
                >
                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>
          )}

          {body}
        </div>
      </div>

      {handleRight && (
        <NodeHandle
          type={handleRight.type ?? "source"}
          position="right"
          {...(handleRight.id && { id: handleRight.id })}
          {...(handleRight.style && { style: handleRight.style })}
          // The source socket agrees with the edge leaving it: once this node
          // has a state, its outgoing edge carries that state's colour.
          {...(config.handleColor && { color: config.handleColor })}
        />
      )}

      {extraHandles}
    </>
  );
}
