import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { CornerDownLeft, Search } from "lucide-react";
import { NodePaletteMethodBadge } from "../../constants/NodePalette";
import { Button } from "../atoms/Button";
import { Kbd } from "../atoms/Kbd";
import { useCloseOnOutsideOrEscape } from "../../hooks/useCloseOnOutsideOrEscape";
import {
  filterNodeSections,
  useNodePaletteSections,
} from "../../hooks/useNodePaletteSections";
import { canStandOnLine } from "../../utils/insertOnEdge";
import type {
  CanvasNodeContextMenuProps,
  CanvasNodeMenuListProps,
  NodePaletteItem,
  NodePaletteSection,
} from "../../types";

const VIEWPORT_MARGIN = 8;
const MENU_WIDTH = 236;

/** Flip away from the edge the menu would overflow, then clamp into view. */
function fitAxis(
  point: number,
  size: number,
  limit: number,
): { readonly offset: number; readonly flipped: boolean } {
  const flipped = point + size + VIEWPORT_MARGIN > limit;
  return {
    offset: Math.max(
      VIEWPORT_MARGIN,
      Math.min(flipped ? point - size : point, limit - size - VIEWPORT_MARGIN),
    ),
    flipped,
  };
}

/**
 * How well an item's own name matches the query: an exact name, then a name
 * that starts with it, then a word inside the name, then the middle of a word.
 * Anything that only matched a method or a description ranks last, because the
 * row's name is what a search is asking for — the SSE row matching `assert`
 * through "…then trigger and assert" must not outrank the Assertion node.
 */
function labelMatchRank(label: string, needle: string): number {
  const name = label.toLowerCase();
  if (name === needle) return 0;
  const at = name.indexOf(needle);
  if (at === 0) return 1;
  if (at === -1) return 4;
  return /[^a-z0-9]/.test(name[at - 1]!) ? 2 : 3;
}

/**
 * The matches, best first: each section's nodes by match quality, then the
 * sections by their best match. Ties keep catalogue order, and an empty query
 * is handed back untouched. The list below renders these sections in order, so
 * reordering them here keeps the highlighted row (index 0) and the first row
 * the same row — which the arrow keys then move from.
 */
function rankNodeSections(
  sections: readonly NodePaletteSection[],
  query: string,
): NodePaletteSection[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...sections];
  const ranked = sections.map((section) => {
    const nodes = section.nodes
      .map((node, order) => ({
        node,
        order,
        rank: labelMatchRank(node.label, needle),
      }))
      .sort((left, right) => left.rank - right.rank || left.order - right.order);
    return {
      section,
      nodes: nodes.map((entry) => entry.node),
      best: nodes[0]?.rank ?? Number.MAX_SAFE_INTEGER,
    };
  });
  ranked.sort((left, right) => left.best - right.best);
  return ranked.map(({ section, nodes }) => ({ ...section, nodes }));
}

/** The quick-add menu's scrolling list: the sections that match, or a note that none do. */
function CanvasNodeMenuList({
  sections,
  query,
  activeIndex,
  onHover,
  onChoose,
}: CanvasNodeMenuListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const isEmpty = sections.every((section) => section.nodes.length === 0);
  let rowIndex = -1;

  useEffect(() => {
    const active = listRef.current?.querySelector('[data-active="true"]');
    // jsdom has no scrollIntoView; the optional call keeps tests off the floor.
    active?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1">
      {isEmpty ? (
        <p className="px-3 py-4 text-center text-xs text-text-secondary">
          No nodes match &ldquo;{query}&rdquo;
        </p>
      ) : (
        sections.map((section) => {
          const Icon = section.icon;
          return (
            <section key={section.key}>
              <div className="sticky top-0 z-10 flex items-center gap-1.5 bg-surface-float px-2 pt-2 pb-1 text-xs font-medium text-text-secondary">
                <Icon className="h-3 w-3" aria-hidden="true" />
                {section.title}
              </div>
              {section.nodes.map((node) => {
                rowIndex += 1;
                const index = rowIndex;
                const isActive = index === activeIndex;
                return (
                  <button
                    key={node.presetId ?? `${section.key}-${node.label}`}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    data-active={isActive}
                    onMouseMove={() => onHover(index)}
                    onClick={() => onChoose(node)}
                    title={node.description}
                    className={`flex h-8 w-full items-center gap-2 rounded-(--aw-radius-md) px-2 text-left text-body ${
                      isActive
                        ? "bg-surface-hover text-text-primary"
                        : "text-text-secondary"
                    }`}
                  >
                    {node.method ? (
                      <span
                        className={`w-11 shrink-0 rounded-(--aw-radius-sm) border px-1 py-px text-center font-mono text-2xs font-semibold ${NodePaletteMethodBadge[node.method] ?? "border-primary/30 bg-primary/10 text-primary"}`}
                      >
                        {node.method}
                      </span>
                    ) : (
                      <span className="flex w-11 shrink-0 justify-center text-text-muted">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {node.label}
                    </span>
                    {isActive && (
                      <CornerDownLeft
                        className="h-3 w-3 shrink-0 text-text-muted"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </section>
          );
        })
      )}
    </div>
  );
}

/**
 * Cursor-anchored quick-add menu: one dense list, type to filter, arrows to
 * move, Enter to drop the node where the pointer was. Same catalogue as the
 * side palette, none of its chrome.
 */
export function CanvasNodeContextMenu({
  x,
  y,
  workspaceId,
  above,
  onSelect,
  onClose,
  onCloseChapters,
}: CanvasNodeContextMenuProps) {
  const onLine = above !== undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [placement, setPlacement] = useState<{ style: CSSProperties; ready: boolean }>({
    style: { left: x, top: y, transformOrigin: "top left" },
    ready: false,
  });

  // Captured once, by the mounting render, before the search field's
  // `autoFocus` takes focus in the commit — a later render (every keystroke in
  // the search) would see that field instead. Escape and picking a node put
  // focus back on the control the menu was opened from; a removed element is
  // left alone rather than being replaced with `<body>`.
  const [trigger] = useState<HTMLElement | null>(() =>
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null,
  );

  const restoreTriggerFocus = (): void => {
    if (trigger !== null && trigger.isConnected) trigger.focus();
  };

  useCloseOnOutsideOrEscape(
    true,
    (reason) => {
      if (reason === "escape") restoreTriggerFocus();
      onClose();
    },
    containerRef,
  );

  const sections = useNodePaletteSections(workspaceId);
  const visibleSections = useMemo(() => {
    const offered = onLine
      ? sections
          .map((section) => ({ ...section, nodes: section.nodes.filter((node) => canStandOnLine(node.type)) }))
          .filter((section) => section.nodes.length > 0)
      : sections;
    return rankNodeSections(filterNodeSections(offered, query), query);
  }, [sections, query, onLine]);
  // One flat ordering so the arrow keys walk across section boundaries.
  const rows = useMemo(
    () => visibleSections.flatMap((section) => section.nodes),
    [visibleSections],
  );

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    // The layout size: the box on screen is still scaled down while it grows in.
    const { offsetWidth, offsetHeight: height } = element;
    const horizontal = fitAxis(x, offsetWidth || MENU_WIDTH, window.innerWidth);
    const vertical = fitAxis(y, height, window.innerHeight);
    // From a line it takes one side of the key, the other one only when that
    // has more room, and scrolls in what room there is.
    const below = window.innerHeight - VIEWPORT_MARGIN - y;
    const up = above !== undefined && height > below && above - VIEWPORT_MARGIN > below;
    const room = up ? above - VIEWPORT_MARGIN : below;
    // Grow out of the corner nearest the cursor, so the menu reads as
    // something the right-click spawned rather than a panel that appeared.
    const flipped = above === undefined ? vertical.flipped : up;
    setPlacement({
      style: {
        left: horizontal.offset,
        ...(above === undefined
          ? { top: vertical.offset }
          : {
              // Held by its lower edge, it stays on the key as a search shortens it.
              ...(up ? { bottom: window.innerHeight - above } : { top: y }),
              ...(height > room ? { maxHeight: room } : {}),
            }),
        transformOrigin: `${flipped ? "bottom" : "top"} ${horizontal.flipped ? "right" : "left"}`,
      },
      ready: true,
    });
  }, [x, y, above]);

  useEffect(() => setActiveIndex(0), [query]);

  const choose = (node: NodePaletteItem): void => {
    onSelect(node);
    restoreTriggerFocus();
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (rows.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : rows.length - 1;
      setActiveIndex((current) => (current + step) % rows.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(rows[activeIndex]!);
    }
  };

  return createPortal(
    <div
      ref={containerRef}
      role="menu"
      aria-label={onLine ? "Add a step on this line" : "Add node to canvas"}
      onKeyDown={onKeyDown}
      style={{ ...placement.style, width: MENU_WIDTH }}
      className={`fixed z-50 flex max-h-[min(62vh,420px)] flex-col overflow-hidden rounded-(--aw-radius-lg) bg-surface-float shadow-float transition-[opacity,transform] duration-chrome-fast ease-chrome motion-reduce:transition-none ${
        placement.ready ? "scale-100 opacity-100" : "scale-95 opacity-0"
      }`}
    >
      {/* `shrink-0`: the list's `flex-1` basis resolves to its content height
          under the menu's max-height, and without it this row was squeezed to
          the input's own 20px, clipping the search field's focus ring. */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Search
          className="h-3.5 w-3.5 shrink-0 text-text-muted"
          aria-hidden="true"
        />
        <input
          autoFocus
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={onLine ? "Search steps to add here" : "Search nodes"}
          placeholder={onLine ? "Search steps…" : "Add node…"}
          className="min-w-0 flex-1 rounded-(--aw-radius-sm) bg-transparent text-body text-text-primary placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-(--aw-select) focus-visible:outline-offset-(--aw-focus-ring-offset)"
        />
        <Kbd>esc</Kbd>
      </div>

      <CanvasNodeMenuList
        sections={visibleSections}
        query={query}
        activeIndex={activeIndex}
        onHover={setActiveIndex}
        onChoose={choose}
      />

      {onCloseChapters && (
        <div className="shrink-0 border-t border-border p-1">
          <Button
            variant="ghost"
            size="sm"
            role="menuitem"
            className="w-full justify-start"
            // Enter here is this button's, not the highlighted node's.
            onKeyDown={(event) => event.stopPropagation()}
            onClick={onCloseChapters}
          >
            Close all chapters
          </Button>
        </div>
      )}
    </div>,
    document.body,
  );
}
