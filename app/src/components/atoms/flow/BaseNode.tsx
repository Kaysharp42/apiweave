import React, { useCallback, useId, useRef } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Minus,
  MoreHorizontal,
  RotateCw,
  X,
} from "lucide-react";
import { IconButton } from "../IconButton";
import { NodeHandle } from "./NodeHandle";
import { NodeRunStrip } from "./NodeRunStrip";
import { NodeRunLineText } from "./NodeRunLineText";
import useCanvasStore from "../../../stores/CanvasStore";
import type { NodeStatus } from "../../../types/NodeStatus";
import type { BaseNodeProps } from "../../../types/BaseNodeProps";

/**
 * The node slab — the shared shell behind every canvas node.
 *
 * Quiet at rest, informative in motion (DESIGN.md §7). An idle node is a lit
 * slab carrying a neutral icon tile, a title, and one muted rest line; it has
 * no glow, no status glyph, no ring and no animation, which is what bounds glow
 * cost by run concurrency rather than node count. A running node is the
 * brightest thing on the canvas.
 *
 * Status is drawn **once**: a single 16px affordance plus the border and glow
 * that state implies. Not a badge and a dot and an icon.
 *
 * Kind has no hue: the tile is a neutral key in a well, and identity comes from
 * the glyph and the words (DESIGN.md §7). An idle canvas therefore carries no
 * outcome colour except the assertion sockets.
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
  /** The 16px status glyph, or null at idle (the absence *is* the idle state). */
  affordance: React.ReactNode;
  ariaLabel: string;
  /** Socket colour for the outgoing edge, so handle and edge agree. Null keeps the resting socket. */
  handleColor: string | null;
  /**
   * Slab background. Light cannot express state as luminance, so running,
   * error and warning take a body wash of `--aw-node-wash` (6% in light, 0% in
   * dark, so one class string serves both themes). Success settles to neutral
   * in both themes.
   */
  surface: string;
}

const AFFORDANCE_CLASS = "w-4 h-4 shrink-0";

const statusConfig: Record<NodeStatus, StatusPresentation> = {
  idle: {
    border: "border-transparent",
    glow: null,
    glowMotion: "",
    glowRest: "",
    affordance: null,
    ariaLabel: "Idle",
    surface: "bg-surface-raised",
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
        className={`${AFFORDANCE_CLASS} animate-spin motion-reduce:animate-none text-status-running`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Running",
    surface:
      "bg-[color-mix(in_srgb,var(--aw-status-running)_var(--aw-node-wash),var(--aw-surface-raised))]",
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
        className={`${AFFORDANCE_CLASS} text-status-success`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Success",
    surface: "bg-surface-raised",
    handleColor: "var(--aw-status-success)",
  },
  error: {
    border: "border-[color-mix(in_srgb,var(--aw-status-error)_70%,transparent)]",
    // Failure persists. On a finished canvas the only lit thing is what broke.
    glow: "shadow-glow-error",
    glowMotion: "",
    glowRest: "opacity-100",
    affordance: (
      <X className={`${AFFORDANCE_CLASS} text-status-error`} aria-hidden="true" />
    ),
    ariaLabel: "Error",
    surface:
      "bg-[color-mix(in_srgb,var(--aw-status-error)_var(--aw-node-wash),var(--aw-surface-raised))]",
    handleColor: "var(--aw-status-error)",
  },
  warning: {
    border: "border-[color-mix(in_srgb,var(--aw-status-warning)_70%,transparent)]",
    glow: "shadow-glow-warning",
    glowMotion: "",
    glowRest: "opacity-100",
    affordance: (
      <RotateCw
        className={`${AFFORDANCE_CLASS} text-status-warning`}
        aria-hidden="true"
      />
    ),
    ariaLabel: "Warning",
    surface:
      "bg-[color-mix(in_srgb,var(--aw-status-warning)_var(--aw-node-wash),var(--aw-surface-raised))]",
    handleColor: "var(--aw-status-warning)",
  },
  skipped: {
    border: "border-transparent",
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
    surface: "bg-surface-raised",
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
  invalid = false,
  handleLeft = false,
  handleRight = false,
  extraHandles = null,
  nodeId,
  collapsible = true,
  showMenu = true,
  typeChip = null,
  restLine,
  activityLine,
  resultSummary,
  metrics,
  progress = null,
  className = "",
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

  const stateConfig = statusConfig[status] ?? statusConfig.idle;
  // Precedence: a run state wins over `invalid`. Only an idle or skipped node
  // borrows the error border to report a run-blocking problem — no glow, no
  // wash, no glyph change.
  const config =
    invalid && (status === "idle" || status === "skipped")
      ? { ...stateConfig, border: "border-status-error" }
      : stateConfig;
  const running = hasRun(status);
  const separated = running || isExpanded;

  const menuVisibility =
    selected || menuOpen
      ? "opacity-100"
      : "opacity-0 group-hover/node:opacity-100 has-[:focus-visible]:opacity-100";

  const body = (
    <>
      {running && (
        <NodeRunStrip
          status={status}
          {...(activityLine && { activityLine })}
          {...(resultSummary && { resultSummary })}
          {...(restLine && { restLine })}
          {...(metrics && { metrics })}
          progress={progress}
        />
      )}

      {!running && status === "skipped" && (
        <div className="px-3 py-2 text-xs leading-tight text-(--aw-node-text-muted)">
          skipped
        </div>
      )}

      {/* The rest line is the collapsed node's identity. Expanded, the config
          it summarises is on screen in full, so repeating it is noise. */}
      {!running && status !== "skipped" && !isExpanded && restLine && (
        <NodeRunLineText line={restLine} tone="rest" className="px-3 py-2" />
      )}

      {children && typeof children === "function"
        ? children({ isExpanded, setIsExpanded })
        : children && <div className="p-3">{children}</div>}
    </>
  );

  return (
    <>
      {handleLeft && (
        <NodeHandle
          type={handleLeft.type ?? "target"}
          position="left"
          {...(handleLeft.id && { id: handleLeft.id })}
          {...(handleLeft.label && { label: handleLeft.label })}
          {...(handleLeft.style && { style: handleLeft.style })}
        />
      )}

      {/* The wrapper exists so the glow layer sits outside the slab's
          overflow-hidden, which would otherwise clip its halo. It also carries
          the selection ring, which composes with the state glow rather than
          replacing it, and the named group the header's ⋯ reveal keys off. */}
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
          "group/node relative rounded-node",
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
            "aw-node-slab relative flex flex-col rounded-node border min-w-[180px] max-w-node overflow-hidden text-xs shadow-node-raised",
            config.surface,
            "transition-colors duration-aw-fast ease-aw-standard motion-reduce:transition-none",
            config.border,
            className,
          ]
            .filter(Boolean)
            .join(" ")}
          aria-label={`Node status: ${config.ariaLabel}`}
        >
          {/* What the step shows when the canvas is zoomed out; index.css swaps
              it for the content below, which keeps its box so no node changes
              size. First in the slab, so a socket inside the body stays on top.
              The name is generated content: the title below already carries
              the text, and it must stay the only copy in the document. */}
          {title && (
            <div
              aria-hidden="true"
              className="aw-node-far"
              data-status={status}
              title={title}
            >
              <div className="aw-node-far__row">
                {icon && <span className="aw-node-far__glyph text-text-secondary">{icon}</span>}
                <span
                  className={[
                    "aw-node-far__name",
                    status === "skipped" ? "text-text-secondary" : "text-text-primary",
                  ].join(" ")}
                  data-name={title}
                />
                {config.affordance && (
                  <span className="aw-node-far__glyph">{config.affordance}</span>
                )}
              </div>
            </div>
          )}

          {title && (
            <div
              className={[
                "flex items-center gap-2 px-3 py-2",
                separated ? "border-b border-border" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {icon && (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-node-tile bg-well text-text-secondary shadow-inset">
                  {icon}
                </span>
              )}

              {/* Title and chips share one wrapping row, one line tall, whose
                  8px row gap puts every line after the first out of view. So
                  a chip is shown whole or not at all — never "W…" or "3…" —
                  and chips follow the title rather than floating to the
                  header's right edge (one place for every chip).

                  Who gives way is decided by the line break, which reads each
                  item's flex basis: the title's is 56px (`basis-14`), so chips
                  that fit beside a 56px title stay on the line and later ones
                  wrap out. 56px, not more: on a 320px node with a status
                  glyph it leaves room for the 99px schema-warning chip, the
                  one chip that is a control. The title then grows (`grow`) into what is left, up
                  to its own text (`max-w-max`), and truncates only if that is
                  not enough — "Check the…" keeps its warning chip, a short
                  title ("End") is not padded. Its `mr-1` plus the row's 4px
                  gap keeps 8px after the title and 4px between chips. No
                  observer: the flex algorithm alone. */}
              <div className="flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-2 overflow-hidden">
                <span
                  className={[
                    "mr-1 max-w-max basis-14 grow truncate text-heading font-semibold leading-tight tracking-[-0.01em]",
                    status === "skipped" ? "text-text-secondary" : "text-text-primary",
                  ].join(" ")}
                  title={title}
                >
                  {title}
                </span>

                {/* `contents`: the wrapper is a hook for tests and styles, not
                    a box, so each chip is its own item in the row's line
                    break. */}
                {typeChip && (
                  <span data-node-chips="true" className="contents">
                    {typeChip}
                  </span>
                )}
              </div>

              <span className="flex shrink-0 items-center gap-2">
                {config.affordance && (
                  <span
                    data-node-affordance={status}
                    className="flex shrink-0 items-center"
                  >
                    {config.affordance}
                  </span>
                )}

                {showMenu && nodeId && (
                  /* The reveal sits on this wrapper, not on the IconButton. The
                     button already owns `transition-[background,box-shadow,color]`
                     and there is no class merge here, so a second `transition-*`
                     utility on it would fight that one: stylesheet order decides,
                     and the hover wash would snap while the opacity ran at the
                     wrong duration. Two elements, two transitions, no conflict.
                     It stays a span, so the button is never `hidden` and keeps
                     its place in the tab order. */
                  <span
                    className={[
                      "nodrag flex shrink-0 items-center transition-opacity duration-aw-fast ease-aw-standard motion-reduce:transition-none",
                      menuVisibility,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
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
                  </span>
                )}

                {collapsible && (
                  <IconButton
                    size="xs"
                    variant="ghost"
                    className="nodrag"
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? "Collapse node" : "Expand node"}
                    title={isExpanded ? "Collapse" : "Expand"}
                    onClick={() => setIsExpanded(!isExpanded)}
                  >
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </IconButton>
                )}
              </span>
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
          {...(handleRight.label && { label: handleRight.label })}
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
