import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmPart } from "@shared/types/RunFilmPart";
import type { RunFilmCheck } from "@shared/types/RunFilmCheck";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmPage } from "../types/FilmPage";
import type { FilmPicture } from "../types/FilmPicture";
import type { FilmScene } from "../types/FilmScene";
import type { FilmStyle } from "../types/FilmStyle";
import { sceneTimeOf } from "./filmFootage";
import { chapterName, pictureStep } from "./filmScene";
import { sceneIndexAt } from "./filmTimeline";

/**
 * Draws a run film's frame for a moment in time. The same time always gives the
 * same frame, so the player and a saved video cannot differ.
 */

/** The size every position below is written for; the canvas is scaled to it. */
export const FILM_WIDTH = 1280;
export const FILM_HEIGHT = 720;

const MARGIN = 28;
const HEADER_HEIGHT = 56;
const LIST_WIDTH = 330;
const CAPTION_TOP = 584;
const STAGE = {
  x: MARGIN,
  y: HEADER_HEIGHT + 12,
  width: FILM_WIDTH - LIST_WIDTH - MARGIN * 2 - 16,
  height: CAPTION_TOP - HEADER_HEIGHT - 28,
} as const;
const LIST = { x: STAGE.x + STAGE.width + 16, y: STAGE.y, width: LIST_WIDTH, height: STAGE.height } as const;
const ROW_HEIGHT = 34;
const RADIUS = 10;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
type Mark = RunFilmStep["outcome"] | "current" | "later";

export function drawFilm(ctx: Ctx, picture: FilmPicture, timeMs: number): void {
  const { film, timeline, style } = picture;
  const index = sceneIndexAt(timeline, timeMs);
  const scene = timeline.scenes[index]!;
  const elapsed = picture.still ? scene.lengthMs : timeMs - scene.startMs;

  ctx.save();
  ctx.scale(ctx.canvas.width / FILM_WIDTH, ctx.canvas.height / FILM_HEIGHT);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = style.ground;
  ctx.fillRect(0, 0, FILM_WIDTH, FILM_HEIGHT);
  if (scene.kind === "opening") drawOpening(ctx, film, style, elapsed);
  else if (scene.kind === "closing") drawClosing(ctx, picture, elapsed);
  else drawSteps(ctx, picture, scene, elapsed);
  ctx.restore();
}

// -------------------- Cards --------------------

function drawOpening(ctx: Ctx, film: RunFilm, style: FilmStyle, elapsed: number): void {
  ctx.globalAlpha = ease(elapsed / 600);
  const noun = film.project === null ? "step" : "workflow";
  const count = film.project === null ? film.steps.filter((step) => step.outcome !== "not-run").length : film.parts.length;
  text(ctx, film.title, MARGIN * 3, 340, { font: `600 52px ${style.sans}`, color: style.text, max: FILM_WIDTH - MARGIN * 6 });
  const facts = [projectFact(film), film.environmentName, dateText(film.startedAt), `${count} ${noun}${count === 1 ? "" : "s"}${film.project === null ? " ran" : ""}`]
    .filter(Boolean)
    .join("  ·  ");
  text(ctx, facts, MARGIN * 3, 388, { font: `400 24px ${style.sans}`, color: style.secondary, max: FILM_WIDTH - MARGIN * 6 });
  ctx.globalAlpha = 1;
}

/** The project's name, once the film was given a title of its own. */
function projectFact(film: RunFilm): string | null {
  return film.title === film.project ? null : film.project;
}

const HEADLINES: Readonly<Record<RunFilm["status"], string>> = {
  completed: "Passed",
  failed: "Failed",
  cancelled: "Cancelled before the end",
  interrupted: "Interrupted before the end",
};

/** What worked, what failed and why, and what was not reached: a run's steps, or a project's workflows. */
function drawClosing(ctx: Ctx, { film, style, leftOut }: FilmPicture, elapsed: number): void {
  const left = MARGIN * 3;
  const width = FILM_WIDTH - left * 2;
  const all: readonly Pick<RunFilmPart, "name" | "outcome" | "note">[] = film.project === null ? film.steps : film.parts;
  const of = (outcome: RunFilmPart["outcome"]) => all.filter((entry) => entry.outcome === outcome);
  const failed = of("failed");
  const notRun = of("not-run");
  ctx.globalAlpha = ease(elapsed / 600);
  text(ctx, HEADLINES[film.status], left, 118, {
    font: `600 44px ${style.sans}`,
    color: film.status === "completed" ? style.passed : film.status === "failed" ? style.failed : style.text,
    max: width,
  });
  text(ctx, [film.title, projectFact(film), film.environmentName, dateText(film.startedAt)].filter(Boolean).join("  ·  "), left, 154, {
    font: `400 20px ${style.sans}`,
    color: style.secondary,
    max: width,
  });

  const figures: [Mark, number, string][] = [
    ["passed", of("passed").length, film.project === null ? "passed" : "workflows passed"],
    ["failed", failed.length, "failed"],
    ["not-run", notRun.length, "did not run"],
  ];
  figures.forEach(([mark, count, label], column) => {
    const x = left + column * 230;
    drawMark(ctx, style, mark, x + 13, 229, 13);
    text(ctx, String(count), x + 40, 242, { font: `600 38px ${style.sans}`, color: style.text });
    text(ctx, label, x, 274, { font: `400 18px ${style.sans}`, color: style.secondary });
  });

  let y = 334;
  const line = (mark: Mark, name: string, note: string | null, color: string): void => {
    drawMark(ctx, style, mark, left + 9, y - 6, 9);
    const nameWidth = text(ctx, name, left + 32, y, { font: `600 19px ${style.sans}`, color: style.text, max: width * 0.4 });
    if (note !== null) text(ctx, note, left + 32 + nameWidth + 16, y, { font: `400 18px ${style.sans}`, color, max: width - nameWidth - 48 });
    y += 36;
  };
  if (film.note !== null) {
    text(ctx, film.note, left, y, { font: `400 19px ${style.sans}`, color: style.failed, max: width });
    y += 40;
  }
  for (const entry of failed.slice(0, 4)) line("failed", entry.name, entry.note, style.failed);
  if (failed.length > 4) line("failed", `${failed.length - 4} more failed`, null, style.failed);
  const listRest = (mark: "passed" | "not-run", entries: ReturnType<typeof of>, words: string): void => {
    const room = Math.max(0, Math.floor((FILM_HEIGHT - 60 - y) / 36));
    if (room === 0) return;
    const listed = entries.length > room ? entries.slice(0, room - 1) : entries;
    for (const entry of listed) line(mark, entry.name, entry.note, style.secondary);
    if (listed.length < entries.length) line(mark, `${entries.length - listed.length} more ${words}`, null, style.secondary);
  };
  listRest("not-run", notRun, "did not run");
  // A run's passed steps were all just shown; a project's workflows are the scoreboard.
  if (film.project !== null) listRest("passed", of("passed"), "passed");
  const remark =
    leftOut.length > 0
      ? leftOutText(leftOut)
      : film.project === null && !film.versionKept
        ? "The version of the workflow that ran is no longer kept, so steps that did not run are not listed."
        : null;
  if (remark !== null) {
    text(ctx, remark, left, FILM_HEIGHT - 34, {
      font: `400 16px ${style.sans}`,
      color: style.secondary,
      max: width,
    });
  }
  ctx.globalAlpha = 1;
}

const OUTCOME_WORDS = [
  ["failed", "failed"],
  ["not-run", "did not run"],
  ["passed", "passed"],
] as const;

/** `Not in this video: 1 failed (Pay), 2 passed (Browse, Sign in)`. Failures lead, so a line cut short still counts them. */
function leftOutText(leftOut: readonly RunFilmPart[]): string {
  const groups = OUTCOME_WORDS.flatMap(([outcome, words]) => {
    const names = leftOut.filter((part) => part.outcome === outcome).map((part) => part.name);
    return names.length === 0 ? [] : [`${names.length} ${words} (${names.join(", ")})`];
  });
  return `Not in this video: ${groups.join(", ")}`;
}

// -------------------- Steps --------------------

function drawSteps(ctx: Ctx, picture: FilmPicture, scene: FilmScene, elapsed: number): void {
  const { film, style } = picture;
  const current = scene.steps.at(-1)!;
  const told = scene.kind === "chapter" || elapsed >= toldAfter(picture, film.steps[current]!, scene.lengthMs);
  drawHeader(ctx, film, style, current);
  panel(ctx, style, STAGE);
  ctx.save();
  roundRect(ctx, STAGE);
  ctx.clip();
  if (scene.kind === "chapter") drawChapter(ctx, picture, scene);
  else drawStage(ctx, picture, film.steps[current]!, elapsed, scene.lengthMs, told);
  ctx.restore();
  if (film.project === null) drawList(ctx, style, film.steps, scene.steps, told);
  else {
    const part = film.steps[current]!.part;
    const more = film.steps.some((step, index) => index > current && step.part === part && step.outcome !== "not-run");
    drawList(ctx, style, film.parts, [part], told && !more);
  }
  if (scene.kind === "chapter") drawCaption(ctx, style, `${chapterName(film, film.steps[current]!)}: ${scene.steps.length} steps passed`, null, false);
  else drawStepCaption(ctx, style, film.steps[current]!, told);
}

function drawHeader(ctx: Ctx, film: RunFilm, style: FilmStyle, current: number): void {
  const ran = film.steps.filter((step) => step.outcome !== "not-run").length;
  const place = film.project === null ? `${current + 1} of ${ran}` : `Workflow ${film.steps[current]!.part + 1} of ${film.parts.length}`;
  const name = text(ctx, film.title, MARGIN, 38, { font: `600 20px ${style.sans}`, color: style.text, max: 620 });
  text(ctx, [projectFact(film), film.environmentName, dateText(film.startedAt)].filter(Boolean).join("  ·  "), MARGIN + name + 16, 38, {
    font: `400 17px ${style.sans}`,
    color: style.secondary,
    max: 460,
  });
  text(ctx, place, FILM_WIDTH - MARGIN, 38, { font: `500 17px ${style.sans}`, color: style.secondary, align: "right" });
}

/** When a scene gives its step's verdict: once the answer is back, or once its page has stopped moving. */
function toldAfter({ pages }: FilmPicture, step: RunFilmStep, lengthMs: number): number {
  const page = pages.get(step.id);
  return page ? Math.max(RETURNED_MS, sceneTimeOf(page, step, lengthMs)(page.durationMs)) : RETURNED_MS;
}

function drawStage(ctx: Ctx, picture: FilmPicture, step: RunFilmStep, elapsed: number, lengthMs: number, told: boolean): void {
  const { style } = picture;
  if (step.type === "browser") {
    const page = step.screenshotId === null && step.footageId === null ? null : picture.pages.get(step.id);
    if (page) drawPage(ctx, picture, step, page, elapsed, lengthMs, told);
    // Undefined is a picture still loading: say nothing rather than claim it is gone.
    else if (page === null) drawPlain(ctx, style, step, "No screenshot is kept for this step");
    return;
  }
  if (step.request !== null) drawRequest(ctx, style, step, elapsed, lengthMs);
  else if (step.checks.length > 0) drawChecks(ctx, style, step.checks, { ...STAGE, y: STAGE.y + 32, height: STAGE.height - 48 }, elapsed, 100, lengthMs);
  else drawPlain(ctx, style, step, durationText(step.durationMs));
}

function drawPlain(ctx: Ctx, style: FilmStyle, step: RunFilmStep, detail: string): void {
  const x = STAGE.x + STAGE.width / 2;
  const y = STAGE.y + STAGE.height / 2;
  drawMark(ctx, style, step.outcome, x, y - 62, 18);
  text(ctx, step.name, x, y, { font: `600 30px ${style.sans}`, color: style.text, max: STAGE.width - 80, align: "center" });
  text(ctx, detail, x, y + 34, { font: `400 19px ${style.sans}`, color: style.secondary, max: STAGE.width - 80, align: "center" });
}

/** The picture as large as fits in the middle of `area`, and where that is. */
function drawImage(ctx: Ctx, style: FilmStyle, image: ImageBitmap, area: Box, failed: boolean): Box {
  const inset = 12;
  const scale = Math.min((area.width - inset * 2) / image.width, (area.height - inset * 2) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const box = { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height };
  ctx.drawImage(image, box.x, box.y, width, height);
  ctx.strokeStyle = failed ? style.failed : style.border;
  ctx.lineWidth = failed ? 3 : 1;
  ctx.strokeRect(box.x, box.y, width, height);
  return box;
}

/** The step's page as it was at this moment, with the pointer that worked it. */
function drawPage(ctx: Ctx, { style, still }: FilmPicture, step: RunFilmStep, page: FilmPage, elapsed: number, lengthMs: number, told: boolean): void {
  const sceneTime = sceneTimeOf(page, step, lengthMs);
  const { image } = page.frames.findLast((frame) => sceneTime(frame.atMs) <= elapsed) ?? page.frames[0]!;
  const { x, y, width, height } = drawImage(ctx, style, image, STAGE, told && step.outcome === "failed");
  const points = page.points.map((point) => ({ at: sceneTime(point.atMs), x: x + point.x * width, y: y + point.y * height }));
  if (points.length > 0) drawPointer(ctx, style, points, { x: x + width / 2, y: y + height / 2 }, elapsed, still);
}

const POINTER_TRAVEL_MS = 500;
const PRESS_MS = 450;

/** The pointer on its way to each place the step acted on, and a ring as it acts. */
function drawPointer(
  ctx: Ctx,
  style: FilmStyle,
  points: readonly { readonly at: number; readonly x: number; readonly y: number }[],
  start: { readonly x: number; readonly y: number },
  elapsed: number,
  still: boolean,
): void {
  let place = start;
  let left = 0;
  for (const point of points) {
    const leave = Math.max(left, point.at - POINTER_TRAVEL_MS);
    if (elapsed < leave) break;
    const share = point.at > leave ? ease((elapsed - leave) / (point.at - leave)) : 1;
    place = { x: place.x + (point.x - place.x) * share, y: place.y + (point.y - place.y) * share };
    const pressed = (elapsed - point.at) / PRESS_MS;
    if (!still && pressed >= 0 && pressed < 1) {
      ctx.globalAlpha = 1 - pressed;
      ctx.strokeStyle = style.running;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 8 + 22 * ease(pressed), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    left = point.at;
  }
  // White with a dark edge, as pointers are: it shows on any page.
  ctx.beginPath();
  ctx.moveTo(place.x, place.y);
  for (const [dx, dy] of POINTER_SHAPE) ctx.lineTo(place.x + dx, place.y + dy);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.stroke();
}

/** From its tip, the outline of an arrow pointer. */
const POINTER_SHAPE = [
  [0, 22],
  [5.5, 17],
  [9, 25],
  [12.5, 23.5],
  [9, 15.8],
  [16, 15.5],
] as const;

/** Milliseconds into the scene: at the service, answering, back. The same for every step, so a failure's extra time is for reading. */
const SENT_MS = 500;
const ANSWERED_MS = 650;
const RETURNED_MS = 1_100;
/** Between one check and the next. */
const CHECK_EVERY_MS = 300;

/** The request going out to the service, and its answer coming back. */
function drawRequest(ctx: Ctx, style: FilmStyle, step: RunFilmStep, elapsed: number, lengthMs: number): void {
  const request = step.request!;
  const withChecks = step.checks.length > 0;
  const top = withChecks ? STAGE.y + 48 : STAGE.y + STAGE.height / 2 - 78;
  const boxes = { width: 250, height: 104 };
  const from: Box = { x: STAGE.x + 32, y: top, ...boxes };
  const to: Box = { x: STAGE.x + STAGE.width - 32 - boxes.width, y: top, ...boxes };
  const answer = step.outcome === "failed" ? style.failed : style.passed;
  const returned = elapsed >= RETURNED_MS;

  service(ctx, style, from, step.name, "This step");
  service(ctx, style, to, request.host, "Service");
  const wire = { left: from.x + from.width + 12, right: to.x - 12, out: top + 34, back: top + 72 };
  arrow(ctx, style.muted, wire.left, wire.right, wire.out);
  if (elapsed >= ANSWERED_MS) arrow(ctx, returned ? answer : style.muted, wire.right, wire.left, wire.back);

  const span = wire.right - wire.left;
  if (elapsed < SENT_MS) dot(ctx, style.running, wire.left + span * ease(elapsed / SENT_MS), wire.out);
  else if (elapsed < ANSWERED_MS) dot(ctx, style.running, wire.right, wire.out);
  else if (!returned) dot(ctx, answer, wire.right - span * ease((elapsed - ANSWERED_MS) / (RETURNED_MS - ANSWERED_MS)), wire.back);

  const middle = (wire.left + wire.right) / 2;
  text(ctx, request.method, middle, wire.out - 12, { font: `600 18px ${style.mono}`, color: style.secondary, align: "center" });
  if (elapsed >= ANSWERED_MS) {
    text(ctx, step.statusCode === null ? "No answer" : String(step.statusCode), middle, wire.back + 30, {
      font: `600 24px ${style.mono}`,
      color: answer,
      align: "center",
    });
  }
  text(ctx, request.path || "/", STAGE.x + STAGE.width / 2, top + 152, {
    font: `400 19px ${style.mono}`,
    color: style.text,
    max: STAGE.width - 80,
    align: "center",
  });
  if (withChecks) drawChecks(ctx, style, step.checks, { ...STAGE, y: top + 190, height: STAGE.y + STAGE.height - top - 200 }, elapsed, RETURNED_MS, lengthMs);
}

function service(ctx: Ctx, style: FilmStyle, box: Box, name: string, role: string): void {
  panel(ctx, style, box, style.raised);
  const x = box.x + box.width / 2;
  text(ctx, name, x, box.y + 50, { font: `600 19px ${style.sans}`, color: style.text, max: box.width - 28, align: "center" });
  text(ctx, role, x, box.y + 76, { font: `400 15px ${style.sans}`, color: style.secondary, align: "center" });
}

/** The checks, appearing one by one from `from`, all of them well before the scene ends. */
function drawChecks(ctx: Ctx, style: FilmStyle, checks: readonly RunFilmCheck[], area: Box, elapsed: number, from: number, lengthMs: number): void {
  const every = Math.min(CHECK_EVERY_MS, (lengthMs * 0.75 - from) / checks.length);
  const left = area.x + 40;
  const width = area.width - 80;
  // A failure is never cut off the end of a long list.
  const ordered = [...checks].sort((a, b) => Number(b.outcome === "failed") - Number(a.outcome === "failed"));
  const shown = checks.reduce((sum, check) => sum + checkHeight(check), 0) <= area.height ? checks : ordered;
  let y = area.y;
  for (const [index, check] of shown.entries()) {
    const height = checkHeight(check);
    const rest = shown.length - index;
    if (y + height + (rest > 1 ? 30 : 0) > area.y + area.height) {
      text(ctx, `${rest} more check${rest === 1 ? "" : "s"}`, left + 32, y + 20, { font: `400 17px ${style.sans}`, color: style.secondary });
      return;
    }
    if (elapsed < from + every * index) return;
    drawMark(ctx, style, check.outcome === "skipped" ? "not-run" : check.outcome, left + 10, y + 14, 10);
    text(ctx, check.text, left + 32, y + 20, { font: `500 20px ${style.sans}`, color: style.text, max: width - 32 });
    const lines = checkDetails(check);
    lines.forEach(([label, value], row) => {
      const lineY = y + 48 + row * 26;
      text(ctx, label, left + 32, lineY, { font: `400 17px ${style.sans}`, color: style.secondary });
      text(ctx, value, left + 122, lineY, { font: `400 17px ${style.mono}`, color: label === "Received" ? style.failed : style.text, max: width - 122 });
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
  return 36 + checkDetails(check).length * 26;
}

/** Steps that all passed, as a list, beside the page they ended on when there is one. */
function drawChapter(ctx: Ctx, { film, style, pages }: FilmPicture, scene: FilmScene): void {
  const steps = scene.steps.map((index) => film.steps[index]!);
  const pictured = pictureStep(film, scene);
  const page = pictured === null ? null : pages.get(pictured.id);
  const width = pictured === null ? STAGE.width : STAGE.width * 0.45;
  if (page) {
    const top = 72;
    drawImage(ctx, style, page.frames.at(-1)!.image, { x: STAGE.x + width, y: STAGE.y + top, width: STAGE.width - width - 8, height: STAGE.height - top * 2 }, false);
  }
  const rows = Math.floor((STAGE.height - 120) / 30);
  text(ctx, chapterName(film, steps[0]!), STAGE.x + 40, STAGE.y + 58, { font: `600 28px ${style.sans}`, color: style.text, max: STAGE.width - 80 });
  const listed = steps.length > rows ? steps.slice(0, rows - 1) : steps;
  listed.forEach((step, row) => {
    const y = STAGE.y + 100 + row * 30;
    drawMark(ctx, style, "passed", STAGE.x + 50, y - 6, 9);
    text(ctx, pictured === null ? step.caption : step.name, STAGE.x + 72, y, { font: `400 18px ${style.sans}`, color: style.secondary, max: width - 84 });
  });
  if (listed.length < steps.length) {
    text(ctx, `${steps.length - listed.length} more steps`, STAGE.x + 72, STAGE.y + 100 + listed.length * 30, { font: `400 18px ${style.sans}`, color: style.secondary });
  }
}

/** Every step of the run or workflow of the project, those in `current` marked and kept in view. */
function drawList(
  ctx: Ctx,
  style: FilmStyle,
  entries: readonly Pick<RunFilmPart, "name" | "outcome">[],
  current: readonly number[],
  told: boolean,
): void {
  panel(ctx, style, LIST);
  const rows = Math.floor((LIST.height - 20) / ROW_HEIGHT);
  const last = current.at(-1)!;
  const top = Math.max(0, Math.min(entries.length - rows, last - Math.floor(rows / 2)));
  entries.slice(top, top + rows).forEach((entry, row) => {
    const index = top + row;
    const y = LIST.y + 10 + row * ROW_HEIGHT;
    const isCurrent = current.includes(index);
    if (isCurrent) {
      ctx.fillStyle = style.raised;
      roundRect(ctx, { x: LIST.x + 8, y, width: LIST.width - 16, height: ROW_HEIGHT }, 6);
      ctx.fill();
    }
    // The verdict shows once the scene has told it.
    const known = isCurrent ? told : entry.outcome === "not-run" || index < current[0]!;
    drawMark(ctx, style, known ? entry.outcome : isCurrent ? "current" : "later", LIST.x + 28, y + ROW_HEIGHT / 2, 8);
    text(ctx, entry.name, LIST.x + 48, y + 23, {
      font: `${isCurrent ? 600 : 400} 16px ${style.sans}`,
      color: isCurrent ? style.text : style.secondary,
      max: LIST.width - 66,
    });
  });
}

function drawStepCaption(ctx: Ctx, style: FilmStyle, step: RunFilmStep, told: boolean): void {
  const saved = step.saved.length === 0 ? null : `Saved ${step.saved.join(", ")}`;
  drawCaption(ctx, style, step.caption, told ? (step.note ?? saved) : null, step.note !== null);
}

function drawCaption(ctx: Ctx, style: FilmStyle, line: string, detail: string | null, failed: boolean): void {
  const width = FILM_WIDTH - MARGIN * 2;
  text(ctx, line, MARGIN, CAPTION_TOP + 44, { font: `600 26px ${style.sans}`, color: style.text, max: width });
  if (detail !== null) text(ctx, detail, MARGIN, CAPTION_TOP + 84, { font: `400 20px ${style.sans}`, color: failed ? style.failed : style.secondary, max: width });
}

// -------------------- Shapes --------------------

/** A step's state as a shape, so it never depends on colour: tick, cross, triangle, dash, and a ring for one still to come. */
function drawMark(ctx: Ctx, style: FilmStyle, mark: Mark, x: number, y: number, size: number): void {
  const color = { passed: style.passed, failed: style.failed, current: style.running, later: style.muted, "not-run": style.muted }[mark];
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

function panel(ctx: Ctx, style: FilmStyle, box: Box, fill: string = style.panel): void {
  roundRect(ctx, box);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function roundRect(ctx: Ctx, box: Box, radius: number = RADIUS): void {
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, radius);
}

function arrow(ctx: Ctx, color: string, from: number, to: number, y: number): void {
  const back = to < from ? 1 : -1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(from, y);
  ctx.lineTo(to, y);
  ctx.moveTo(to + back * 8, y - 6);
  ctx.lineTo(to, y);
  ctx.lineTo(to + back * 8, y + 6);
  ctx.stroke();
}

function dot(ctx: Ctx, color: string, x: number, y: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, 8, 0, Math.PI * 2);
  ctx.fill();
}

type TextOptions = { readonly font: string; readonly color: string; readonly max?: number; readonly align?: CanvasTextAlign };

/** Draws one line, cut with an ellipsis to fit `max`, and returns its width. */
function text(ctx: Ctx, value: string, x: number, y: number, { font, color, max = Infinity, align = "left" }: TextOptions): number {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  const line = fitted(ctx, value, max);
  ctx.fillText(line, x, y);
  return ctx.measureText(line).width;
}

function fitted(ctx: Ctx, value: string, max: number): string {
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

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Fast out, soft landing; anything past 1 is done. */
function ease(value: number): number {
  return 1 - (1 - clamp(value)) ** 3;
}

function durationText(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function dateText(iso: string | null): string {
  return iso === null ? "" : new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
