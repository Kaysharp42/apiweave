import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmCheck } from "@shared/types/RunFilmCheck";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmBox } from "../types/FilmBox";
import type { FilmContext } from "../types/FilmContext";
import type { FilmStyle } from "../types/FilmStyle";
import { clamp, drawMark, durationText, ease, label, panel, plural, roundRect, STAGE, text } from "./filmShapes";

/** A request step's scene: what was sent where, what came back and how fast, and what was checked. */

/** Milliseconds into the scene: at the service, answering, back. The same for every step, so a failure's extra time is for reading. */
const SENT_MS = 500;
const ANSWERED_MS = 650;
export const RETURNED_MS = 1_100;
/** Between one check and the next. */
const CHECK_EVERY_MS = 300;

const GAP = 16;
const CARD: FilmBox = { x: STAGE.x, y: STAGE.y, width: 700, height: STAGE.height };
const CHECKS: FilmBox = { x: CARD.x + CARD.width + GAP, y: STAGE.y, width: STAGE.width - CARD.width - GAP, height: STAGE.height };
const PAD = 36;

export function drawRequest(ctx: FilmContext, style: FilmStyle, film: RunFilm, step: RunFilmStep, elapsed: number, lengthMs: number): void {
  const request = step.request!;
  const left = CARD.x + PAD;
  const width = CARD.width - PAD * 2;
  const answer = step.outcome === "failed" ? style.failed : style.passed;
  panel(ctx, style, CARD);

  label(ctx, style, "Request", left, CARD.y + 48);
  const method = pill(ctx, style, request.method, left, CARD.y + 66);
  text(ctx, request.path || "/", left + method + 14, CARD.y + 91, { font: `500 26px ${style.mono}`, color: style.text, max: width - method - 14 });
  text(ctx, request.host, left, CARD.y + 128, { font: `400 17px ${style.sans}`, color: style.secondary, max: width });

  // The request on its way to the service, and the answer on its way back.
  const wire = { left: left + 6, right: left + width - 6, y: CARD.y + 190 };
  const span = wire.right - wire.left;
  const returned = elapsed >= RETURNED_MS;
  ctx.strokeStyle = returned ? answer : style.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(wire.left, wire.y);
  ctx.lineTo(wire.right, wire.y);
  ctx.stroke();
  dot(ctx, style.muted, wire.left, wire.y, 5);
  dot(ctx, elapsed >= SENT_MS ? (elapsed >= ANSWERED_MS ? answer : style.running) : style.muted, wire.right, wire.y, 5);
  if (elapsed < SENT_MS) dot(ctx, style.running, wire.left + span * ease(elapsed / SENT_MS), wire.y, 8);
  else if (elapsed >= ANSWERED_MS && !returned) dot(ctx, answer, wire.right - span * ease((elapsed - ANSWERED_MS) / (RETURNED_MS - ANSWERED_MS)), wire.y, 8);
  text(ctx, "This step", wire.left, wire.y + 26, { font: `400 14px ${style.sans}`, color: style.muted });
  text(ctx, "Service", wire.right, wire.y + 26, { font: `400 14px ${style.sans}`, color: style.muted, align: "right" });

  if (elapsed >= ANSWERED_MS) {
    ctx.globalAlpha = ease((elapsed - ANSWERED_MS) / 300);
    drawResponse(ctx, style, film, step, { x: left, y: CARD.y + 262, width, height: 0 }, answer, clamp((elapsed - ANSWERED_MS) / (RETURNED_MS - ANSWERED_MS)));
    ctx.globalAlpha = 1;
  }
  drawChecksPanel(ctx, style, step.checks, CHECKS, elapsed, RETURNED_MS, lengthMs);
}

function drawResponse(ctx: FilmContext, style: FilmStyle, film: RunFilm, step: RunFilmStep, at: FilmBox, answer: string, grown: number): void {
  label(ctx, style, "Response", at.x, at.y);
  const code = text(ctx, step.statusCode === null ? "No answer" : String(step.statusCode), at.x, at.y + 62, { font: `600 54px ${style.mono}`, color: answer });
  if (step.statusText !== null) text(ctx, step.statusText, at.x + code + 18, at.y + 60, { font: `400 26px ${style.sans}`, color: style.text, max: at.width - code - 18 });

  // How long it took, against the slowest request of the run: a bar says "slow" before a number does.
  const requests = film.steps.filter((other) => other.request !== null && other.outcome !== "not-run");
  const slowest = Math.max(...requests.map((other) => other.durationMs));
  const top = at.y + 108;
  label(ctx, style, "Time", at.x, top);
  const time = text(ctx, durationText(step.durationMs), at.x, top + 34, { font: `600 24px ${style.sans}`, color: style.text });
  const bar = { x: at.x + Math.max(110, time + 20), y: top + 18, width: 300, height: 10 };
  roundRect(ctx, bar, 5);
  ctx.fillStyle = style.raised;
  ctx.fill();
  roundRect(ctx, { ...bar, width: Math.max(10, bar.width * (slowest > 0 ? step.durationMs / slowest : 1)) * ease(grown) }, 5);
  ctx.fillStyle = style.secondary;
  ctx.fill();
  const notes = [
    ...(requests.length > 2 && step.durationMs === slowest ? ["slowest request of this run"] : []),
    ...(step.attempts > 1 ? [`sent ${step.attempts} times`] : []),
  ];
  text(ctx, notes.join("  ·  "), at.x, top + 64, { font: `400 16px ${style.sans}`, color: style.secondary, max: at.width });

  if (step.saved.length === 0) return;
  const savedTop = top + 22;
  label(ctx, style, "Saved for later steps", at.x, savedTop + 92);
  let x = at.x;
  for (const [index, name] of step.saved.entries()) {
    // The last one that fits says how many are left.
    const rest = step.saved.length - index;
    ctx.font = `500 16px ${style.mono}`;
    if (x + ctx.measureText(name).width + 28 > at.x + at.width - (rest > 1 ? 90 : 0)) {
      text(ctx, `${rest} more`, x, savedTop + 127, { font: `400 16px ${style.sans}`, color: style.secondary });
      return;
    }
    x += pill(ctx, style, name, x, savedTop + 106) + 8;
  }
}

/** A word in a rounded box; returns its width. */
function pill(ctx: FilmContext, style: FilmStyle, word: string, x: number, y: number): number {
  ctx.font = `600 16px ${style.mono}`;
  const width = ctx.measureText(word).width + 24;
  roundRect(ctx, { x, y, width, height: 32 }, 8);
  ctx.fillStyle = style.raised;
  ctx.fill();
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, word, x + 12, y + 22, { font: `600 16px ${style.mono}`, color: style.text });
  return width;
}

function dot(ctx: FilmContext, color: string, x: number, y: number, radius: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** The step's checks in a panel of their own, counted in its heading; a step without any says so. */
export function drawChecksPanel(ctx: FilmContext, style: FilmStyle, checks: readonly RunFilmCheck[], box: FilmBox, elapsed: number, from: number, lengthMs: number): void {
  panel(ctx, style, box);
  const left = box.x + PAD;
  label(ctx, style, "Checks", left, box.y + 48);
  if (checks.length === 0) {
    text(ctx, "This step checks nothing", left, box.y + 90, { font: `400 18px ${style.sans}`, color: style.secondary, max: box.width - PAD * 2 });
    return;
  }
  const passed = checks.filter((check) => check.outcome === "passed").length;
  if (elapsed >= from) {
    text(ctx, `${passed} of ${plural(checks.length, "check")} passed`, box.x + box.width - PAD, box.y + 48, {
      font: `400 14px ${style.sans}`,
      color: style.secondary,
      align: "right",
    });
  }
  drawChecks(ctx, style, checks, { x: left, y: box.y + 68, width: box.width - PAD * 2, height: box.height - 92 }, elapsed, from, lengthMs);
}

/** The checks, appearing one by one from `from`, all of them well before the scene ends. */
function drawChecks(ctx: FilmContext, style: FilmStyle, checks: readonly RunFilmCheck[], area: FilmBox, elapsed: number, from: number, lengthMs: number): void {
  const every = Math.min(CHECK_EVERY_MS, (lengthMs * 0.75 - from) / checks.length);
  // A failure is never cut off the end of a long list.
  const ordered = [...checks].sort((a, b) => Number(b.outcome === "failed") - Number(a.outcome === "failed"));
  const shown = checks.reduce((sum, check) => sum + checkHeight(check), 0) <= area.height ? checks : ordered;
  let y = area.y;
  for (const [index, check] of shown.entries()) {
    const height = checkHeight(check);
    const rest = shown.length - index;
    if (y + height + (rest > 1 ? 30 : 0) > area.y + area.height) {
      text(ctx, `${rest} more check${rest === 1 ? "" : "s"}`, area.x + 30, y + 20, { font: `400 16px ${style.sans}`, color: style.secondary });
      return;
    }
    if (elapsed < from + every * index) return;
    drawMark(ctx, style, check.outcome === "skipped" ? "not-run" : check.outcome, area.x + 10, y + 14, 9);
    text(ctx, check.text, area.x + 30, y + 20, { font: `500 18px ${style.sans}`, color: check.outcome === "skipped" ? style.secondary : style.text, max: area.width - 30 });
    checkDetails(check).forEach(([name, value], row) => {
      const lineY = y + 46 + row * 24;
      text(ctx, name, area.x + 30, lineY, { font: `400 15px ${style.sans}`, color: style.secondary });
      text(ctx, value, area.x + 112, lineY, { font: `400 15px ${style.mono}`, color: name === "Received" ? style.failed : style.text, max: area.width - 112 });
    });
    y += height;
  }
}

function checkDetails(check: RunFilmCheck): [string, string][] {
  if (check.outcome !== "failed") return [];
  return [
    ...(check.expected === undefined ? [] : ([["Expected", check.expected]] as [string, string][])),
    ...(check.received === undefined ? [] : ([["Received", check.received]] as [string, string][])),
    ...(check.reason === undefined ? [] : ([["Why", check.reason]] as [string, string][])),
  ];
}

function checkHeight(check: RunFilmCheck): number {
  return 36 + checkDetails(check).length * 24;
}
