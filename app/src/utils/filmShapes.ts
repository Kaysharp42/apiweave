import type { FilmBox } from "../types/FilmBox";
import type { FilmContext } from "../types/FilmContext";
import type { FilmMark } from "../types/FilmMark";
import type { FilmStyle } from "../types/FilmStyle";

/** The shapes and text every scene of a film is drawn with. */

export const FILM_WIDTH = 1280;
export const FILM_HEIGHT = 720;
export const MARGIN = 28;
/** Where a step's scene is drawn, between the header and the caption. */
export const STAGE: FilmBox = { x: MARGIN, y: 58, width: FILM_WIDTH - MARGIN * 2, height: 586 };

type TextOptions = { readonly font: string; readonly color: string; readonly max?: number; readonly align?: CanvasTextAlign };

/** Draws one line, cut with an ellipsis to fit `max`, and returns its width. */
export function text(ctx: FilmContext, value: string, x: number, y: number, { font, color, max = Infinity, align = "left" }: TextOptions): number {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  const line = fitted(ctx, value, max);
  ctx.fillText(line, x, y);
  return ctx.measureText(line).width;
}

function fitted(ctx: FilmContext, value: string, max: number): string {
  if (ctx.measureText(value).width <= max) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (ctx.measureText(`${value.slice(0, middle)}…`).width <= max) low = middle;
    else high = middle - 1;
  }
  return `${value.slice(0, low).trimEnd()}…`;
}

/** A small heading over a group of facts. */
export function label(ctx: FilmContext, style: FilmStyle, value: string, x: number, y: number): void {
  text(ctx, value.toUpperCase(), x, y, { font: `600 13px ${style.sans}`, color: style.muted });
}

/** A step's state as a shape, so it never depends on colour: tick, cross, triangle, dash, and a ring for one still to come. */
export function drawMark(ctx: FilmContext, style: FilmStyle, mark: FilmMark, x: number, y: number, size: number): void {
  const color = markColor(style, mark);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 10, size / 10);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (mark === "passed") {
    ctx.moveTo(-8, 0);
    ctx.lineTo(-2, 6);
    ctx.lineTo(8, -6);
    ctx.stroke();
  } else if (mark === "failed") {
    ctx.moveTo(-6, -6);
    ctx.lineTo(6, 6);
    ctx.moveTo(6, -6);
    ctx.lineTo(-6, 6);
    ctx.stroke();
  } else if (mark === "current") {
    ctx.moveTo(-5, -7);
    ctx.lineTo(7, 0);
    ctx.lineTo(-5, 7);
    ctx.closePath();
    ctx.fill();
  } else if (mark === "later") {
    ctx.lineWidth = 2;
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.moveTo(-6, 0);
    ctx.lineTo(6, 0);
    ctx.stroke();
  }
  ctx.restore();
}

export function markColor(style: FilmStyle, mark: FilmMark): string {
  return { passed: style.passed, failed: style.failed, current: style.running, later: style.muted, "not-run": style.muted }[mark];
}

export function panel(ctx: FilmContext, style: FilmStyle, box: FilmBox, fill: string = style.panel): void {
  roundRect(ctx, box);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function roundRect(ctx: FilmContext, box: FilmBox, radius = 10): void {
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, radius);
}

export function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Fast out, soft landing; anything past 1 is done. */
export function ease(value: number): number {
  return 1 - (1 - clamp(value)) ** 3;
}

export function durationText(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function dateText(iso: string | null): string {
  return iso === null ? "" : new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
