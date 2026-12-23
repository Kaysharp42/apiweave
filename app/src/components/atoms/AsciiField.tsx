import { useEffect, useRef } from "react";
import type { AsciiFieldProps } from "../../types/AsciiFieldProps";
import {
  ASCII_FALLBACK_CELL_WIDTH,
  ASCII_FONT_SIZE,
  ASCII_LINE_HEIGHT,
  ASCII_ROWS,
  SWEEP_TOTAL_MS,
  SWEEP_TRAVEL_PX,
  asciiColumnsFor,
  asciiRowAlpha,
  asciiRowSweep,
  buildAsciiRows,
} from "../../utils/asciiField";

/** One seed per page session: every page shows the same field, and a reload
 * shows a new one. */
const SESSION_SEED = Math.floor(Math.random() * 0x100000000);

/**
 * The mono family the bundled font declares (`--font-mono`, `index.css`), read
 * at measure time so the field and every `font-mono` surface are one family.
 * The fallback is the same string the token used before it was readable — a
 * document whose stylesheet has not loaded still measures with a mono face.
 */
const MONO_FONT_TOKEN = "--font-mono";
const FALLBACK_FONT_FAMILY = `"JetBrains Mono", ui-monospace, monospace`;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** The `ctx.font` string for a resolved mono family. */
function fontFor(family: string): string {
  return `500 ${ASCII_FONT_SIZE}px ${family}`;
}
/** What the theme switch writes on `<html>` (App.tsx), plus inline tokens.
 * `data-interface-theme` is in the list because two dark-family themes can
 * share `.dark` and change only the accent; without it the field would keep the
 * previous theme's glyph colour. */
export const THEME_ATTRIBUTES = [
  "class",
  "data-theme",
  "data-interface-theme",
  "style",
];

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION).matches
  );
}

/**
 * The ASCII glow field: a pool of accent glyphs from just past the top-right
 * corner of whatever it is mounted in. Purely decorative — hidden from
 * assistive tech, never hit-tested, and drawn at low alpha so the content in
 * front keeps its contrast.
 *
 * Mount it as the first child of a positioned page container; it fills the
 * container and paints behind later siblings. Never mount it inside the
 * ReactFlow canvas: the accent does not belong there.
 *
 * The field is static. It sweeps in once (rows slide in from the right, top
 * first, 520ms) on mount and whenever the theme changes the accent; under
 * `prefers-reduced-motion` or in a hidden document it is painted in place.
 * Rows are rebuilt only when the column count changes, and the canvas is
 * sized to the field, not to the page.
 */
export function AsciiField({
  className = "",
  seed = SESSION_SEED,
}: AsciiFieldProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const hostNode = hostRef.current;
    const canvasNode = canvasRef.current;
    if (hostNode === null || canvasNode === null) return;
    // jsdom, or a context lost to the GPU process: nothing to draw with.
    const context = canvasNode.getContext("2d");
    if (context === null) return;
    // Re-bound so the narrowing reaches the closures below.
    const host: HTMLDivElement = hostNode;
    const canvas: HTMLCanvasElement = canvasNode;
    const ctx: CanvasRenderingContext2D = context;

    let disposed = false;
    let frame = 0;
    let sweepStart: number | null = null;
    let cols = 0;
    let dpr = 0;
    let rows: readonly string[] = [];
    let font = fontFor(FALLBACK_FONT_FAMILY);
    let cellWidth = measureCell();
    let color = readColor();
    let dprQuery: MediaQueryList | null = null;

    function readFontFamily(): string {
      const family = getComputedStyle(host)
        .getPropertyValue(MONO_FONT_TOKEN)
        .trim();
      return family === "" ? FALLBACK_FONT_FAMILY : family;
    }

    function measureCell(): number {
      font = fontFor(readFontFamily());
      ctx.font = font;
      const width = ctx.measureText("M").width;
      return width > 0 ? width : ASCII_FALLBACK_CELL_WIDTH;
    }

    function readColor(): string {
      const style = getComputedStyle(host);
      return style.getPropertyValue("--aw-primary").trim() || style.color;
    }

    /** Fit the field to the host. Returns whether the canvas was resized
     * (which also clears it). */
    function layout(): boolean {
      const nextCols = asciiColumnsFor(host.clientWidth, cellWidth);
      const nextDpr = window.devicePixelRatio || 1;
      if (nextCols === cols && nextDpr === dpr) return false;
      if (nextDpr !== dpr) watchDpr(nextDpr);
      cols = nextCols;
      dpr = nextDpr;
      rows = buildAsciiRows(seed, cols);
      const width = Math.ceil(cols * cellWidth);
      const height = Math.ceil(ASCII_ROWS * ASCII_LINE_HEIGHT);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      return true;
    }

    /** Draw the field. `elapsed` is ms into the sweep, or null when settled. */
    function paint(elapsed: number | null): void {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(
        0,
        0,
        cols * cellWidth + SWEEP_TRAVEL_PX,
        ASCII_ROWS * ASCII_LINE_HEIGHT,
      );
      ctx.font = font;
      // JetBrains Mono joins runs like `===` and `+++` into ligatures, which
      // breaks the cell grid; optimizeSpeed turns ligatures off.
      ctx.textRendering = "optimizeSpeed";
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      rows.forEach((text, row) => {
        if (text === "") return;
        const progress = elapsed === null ? 1 : asciiRowSweep(row, elapsed);
        if (progress <= 0) return;
        ctx.globalAlpha = asciiRowAlpha(row) * progress;
        ctx.fillText(
          text,
          (1 - progress) * SWEEP_TRAVEL_PX,
          row * ASCII_LINE_HEIGHT + ASCII_LINE_HEIGHT / 2,
        );
      });
      ctx.globalAlpha = 1;
    }

    function stopSweep(): void {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
      sweepStart = null;
    }

    function tick(now: number): void {
      frame = 0;
      if (sweepStart === null) sweepStart = now;
      const elapsed = now - sweepStart;
      if (elapsed >= SWEEP_TOTAL_MS) {
        sweepStart = null;
        paint(null);
        return;
      }
      paint(elapsed);
      frame = requestAnimationFrame(tick);
    }

    function sweep(): void {
      stopSweep();
      if (prefersReducedMotion() || document.hidden) {
        paint(null);
        return;
      }
      paint(0);
      frame = requestAnimationFrame(tick);
    }

    /** Repaint after a resize unless the sweep will paint the next frame. */
    function refit(): void {
      if (layout() && frame === 0) paint(null);
    }

    // `devicePixelRatio` changes (the window moved to another monitor, or the
    // zoom changed) fire no resize on the host, so watch the ratio itself.
    function watchDpr(ratio: number): void {
      dprQuery?.removeEventListener("change", refit);
      dprQuery = null;
      if (typeof window.matchMedia !== "function") return;
      dprQuery = window.matchMedia(`(resolution: ${ratio}dppx)`);
      dprQuery.addEventListener("change", refit);
    }

    // A tab hidden mid-sweep settles at once: nobody is watching it, and
    // replaying it on return would be motion with no cause.
    function onVisibility(): void {
      if (document.hidden && frame !== 0) {
        stopSweep();
        paint(null);
      }
    }

    const resizeObserver = new ResizeObserver(refit);
    resizeObserver.observe(host);

    const themeObserver = new MutationObserver(() => {
      const next = readColor();
      if (next === color) return;
      color = next;
      sweep();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: THEME_ATTRIBUTES,
    });

    document.addEventListener("visibilitychange", onVisibility);

    layout();
    sweep();

    // The bundled mono may still be loading; its advance decides the width.
    void document.fonts?.load(font).then(() => {
      if (disposed) return;
      const measured = measureCell();
      if (measured === cellWidth) return;
      cellWidth = measured;
      cols = 0;
      refit();
    });

    return () => {
      disposed = true;
      stopSweep();
      resizeObserver.disconnect();
      themeObserver.disconnect();
      dprQuery?.removeEventListener("change", refit);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [seed]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      data-testid="ascii-field"
      className={[
        "pointer-events-none absolute inset-0 select-none overflow-hidden",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <canvas ref={canvasRef} className="absolute right-0 top-0" />
    </div>
  );
}
