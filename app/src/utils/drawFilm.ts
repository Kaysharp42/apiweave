import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmContext } from "../types/FilmContext";
import type { FilmMark } from "../types/FilmMark";
import type { FilmPicture } from "../types/FilmPicture";
import type { FilmScene } from "../types/FilmScene";
import type { FilmStyle } from "../types/FilmStyle";
import { drawClosing, drawOpening, projectFact } from "./drawFilmCards";
import { drawNoPage, drawPage, drawWindow } from "./drawFilmPage";
import { drawChecksPanel, drawRequest, RETURNED_MS } from "./drawFilmRequest";
import { sceneTimeOf } from "./filmFootage";
import { pictureStep } from "./filmScene";
import { dateText, drawMark, durationText, FILM_HEIGHT, FILM_WIDTH, markColor, MARGIN, panel, roundRect, STAGE, text } from "./filmShapes";
import { sceneIndexAt } from "./filmTimeline";
import { appName } from "@shared/utils/appName";

/**
 * Draws a run film's frame for a moment in time. The same time always gives the
 * same frame, so the player and a saved video cannot differ.
 */
export function drawFilm(ctx: FilmContext, picture: FilmPicture, timeMs: number): void {
  const { timeline, style } = picture;
  const scene = timeline.scenes[sceneIndexAt(timeline, timeMs)]!;
  const elapsed = picture.still ? scene.lengthMs : timeMs - scene.startMs;

  ctx.save();
  ctx.scale(ctx.canvas.width / FILM_WIDTH, ctx.canvas.height / FILM_HEIGHT);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = style.ground;
  ctx.fillRect(0, 0, FILM_WIDTH, FILM_HEIGHT);
  if (scene.kind === "opening") drawOpening(ctx, picture, elapsed);
  else if (scene.kind === "closing") drawClosing(ctx, picture, scene, elapsed);
  else drawSteps(ctx, picture, scene, elapsed);
  // Where the video came from, for whoever it is sent to.
  text(ctx, appName(), FILM_WIDTH - MARGIN, FILM_HEIGHT - 22, { font: `600 15px ${style.sans}`, color: style.muted, align: "right" });
  ctx.restore();
}

function drawSteps(ctx: FilmContext, picture: FilmPicture, scene: FilmScene, elapsed: number): void {
  const { film, style } = picture;
  const step = film.steps[scene.steps.at(-1)!]!;
  const told = scene.kind === "chapter" || elapsed >= toldAfter(picture, step, scene.lengthMs);
  drawHeader(ctx, film, style, scene, told);
  if (scene.kind === "chapter") drawChapter(ctx, picture, scene);
  else drawStage(ctx, picture, step, elapsed, scene.lengthMs, told);
  if (scene.kind === "chapter") drawCaption(ctx, style, "passed", `${film.parts[step.part]!.name}: ${scene.steps.length} steps passed`, null, false);
  else {
    const saved = step.saved.length === 0 || step.request !== null ? null : `Saved ${step.saved.join(", ")}`;
    drawCaption(ctx, style, told ? step.outcome : "current", step.caption, told ? (step.note ?? saved) : null, step.note !== null);
  }
}

/** When a scene gives its step's verdict: once the answer is back, or once its page has stopped moving. */
function toldAfter({ pages }: FilmPicture, step: RunFilmStep, lengthMs: number): number {
  if (step.type !== "browser") return RETURNED_MS;
  // A quick step's scene can be over before an answer would be back.
  const soonest = Math.min(RETURNED_MS, lengthMs / 2);
  const page = pages.get(step.id);
  return page ? Math.max(soonest, sceneTimeOf(page, step, lengthMs)(page.durationMs)) : soonest;
}

/** The film's name, and where in it the scene is: one piece of a strip for each step, or each workflow of a project. */
function drawHeader(ctx: FilmContext, film: RunFilm, style: FilmStyle, scene: FilmScene, told: boolean): void {
  const current = scene.steps.at(-1)!;
  const part = film.steps[current]!.part;
  const ran = film.steps.filter((step) => step.outcome !== "not-run").length;
  const place = film.project === null ? `Step ${current + 1} of ${ran}` : `${film.parts[part]!.name}  ·  workflow ${part + 1} of ${film.parts.length}`;
  const placeWidth = text(ctx, place, FILM_WIDTH - MARGIN, 32, { font: `500 16px ${style.sans}`, color: style.secondary, align: "right", max: 520 });
  const room = FILM_WIDTH - MARGIN * 2 - placeWidth - 32;
  const name = text(ctx, film.title, MARGIN, 32, { font: `600 19px ${style.sans}`, color: style.text, max: room * 0.6 });
  text(ctx, [projectFact(film), film.environmentName, dateText(film.startedAt)].filter(Boolean).join("  ·  "), MARGIN + name + 16, 32, {
    font: `400 16px ${style.sans}`,
    color: style.secondary,
    max: room - name - 16,
  });

  // A project's workflow is told once its last scene is.
  const more = film.steps.some((step, index) => index > current && step.part === part && step.outcome !== "not-run");
  const pieces: readonly FilmMark[] =
    film.project === null
      ? film.steps.map((step, index) => (scene.steps.includes(index) ? (told ? step.outcome : "current") : index < scene.steps[0]! ? step.outcome : "later"))
      : film.parts.map((entry, index) => (index === part ? (told && !more ? entry.outcome : "current") : index < part ? entry.outcome : "later"));
  const gap = pieces.length > 80 ? 1 : 3;
  const width = (FILM_WIDTH - MARGIN * 2 + gap) / pieces.length;
  pieces.forEach((piece, index) => {
    roundRect(ctx, { x: MARGIN + index * width, y: 44, width: Math.max(1, width - gap), height: 4 }, 2);
    ctx.fillStyle = piece === "later" || piece === "not-run" ? style.border : markColor(style, piece);
    ctx.fill();
  });
}

function drawStage(ctx: FilmContext, picture: FilmPicture, step: RunFilmStep, elapsed: number, lengthMs: number, told: boolean): void {
  const { film, style } = picture;
  if (step.type === "browser") {
    const page = step.screenshotId === null && step.footageId === null ? null : picture.pages.get(step.id);
    // The address is the page's after the step: until the step acts, the window still shows the one before.
    const before = film.steps.slice(0, film.steps.indexOf(step)).findLast((earlier) => earlier.part === step.part && earlier.page !== null)?.page;
    const actsAt = page ? sceneTimeOf(page, step, lengthMs)(page.points.at(-1)?.atMs ?? 0) : 0;
    drawWindow(ctx, style, elapsed >= actsAt ? step.page : (before ?? step.page), told && step.outcome === "failed", () => {
      if (page) drawPage(ctx, style, step, page, elapsed, lengthMs, picture.still);
      // Undefined is a picture still loading: say nothing rather than claim it is gone.
      else if (page === null) drawNoPage(ctx, style, "No picture of the page is kept for this step");
    });
    return;
  }
  if (step.request !== null) drawRequest(ctx, style, film, step, elapsed, lengthMs);
  else if (step.checks.length > 0) drawChecksPanel(ctx, style, step.checks, STAGE, elapsed, 100, lengthMs);
  else {
    panel(ctx, style, STAGE);
    const x = STAGE.x + STAGE.width / 2;
    const y = STAGE.y + STAGE.height / 2;
    drawMark(ctx, style, step.outcome, x, y - 62, 18);
    text(ctx, step.name, x, y, { font: `600 30px ${style.sans}`, color: style.text, max: STAGE.width - 80, align: "center" });
    text(ctx, durationText(step.durationMs), x, y + 34, { font: `400 19px ${style.sans}`, color: style.secondary, max: STAGE.width - 80, align: "center" });
  }
}

/** Steps that all passed, as a list, beside the page they ended on when there is one. */
function drawChapter(ctx: FilmContext, { film, style, pages }: FilmPicture, scene: FilmScene): void {
  const steps = scene.steps.map((index) => film.steps[index]!);
  const pictured = pictureStep(film, scene);
  const page = pictured === null ? null : pages.get(pictured.id);
  const width = page ? STAGE.width * 0.42 : STAGE.width;
  panel(ctx, style, STAGE);
  if (page) {
    const image = page.frames.at(-1)!.image;
    const shown = { x: STAGE.x + width, width: STAGE.width - width - 32 };
    const height = (shown.width * image.height) / image.width;
    const y = STAGE.y + (STAGE.height - height) / 2;
    ctx.drawImage(image, shown.x, y, shown.width, height);
    ctx.strokeStyle = style.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(shown.x, y, shown.width, height);
  }
  const rows = Math.floor((STAGE.height - 120) / 32);
  text(ctx, film.parts[steps[0]!.part]!.name, STAGE.x + 40, STAGE.y + 62, { font: `600 28px ${style.sans}`, color: style.text, max: width - 80 });
  const listed = steps.length > rows ? steps.slice(0, rows - 1) : steps;
  listed.forEach((step, row) => {
    const y = STAGE.y + 108 + row * 32;
    drawMark(ctx, style, "passed", STAGE.x + 50, y - 6, 9);
    text(ctx, page ? step.name : step.caption, STAGE.x + 74, y, { font: `400 18px ${style.sans}`, color: style.secondary, max: width - 110 });
  });
  if (listed.length < steps.length) {
    text(ctx, `${steps.length - listed.length} more steps`, STAGE.x + 74, STAGE.y + 108 + listed.length * 32, { font: `400 18px ${style.sans}`, color: style.secondary });
  }
}

/** Under the stage: what the step is, and once it is told, why it failed or what it saved. */
function drawCaption(ctx: FilmContext, style: FilmStyle, mark: FilmMark, line: string, detail: string | null, failed: boolean): void {
  const width = FILM_WIDTH - MARGIN * 2 - 150;
  drawMark(ctx, style, mark, MARGIN + 11, 669, 10);
  text(ctx, line, MARGIN + 34, 677, { font: `600 22px ${style.sans}`, color: style.text, max: width });
  if (detail !== null) text(ctx, detail, MARGIN + 34, 704, { font: `400 16px ${style.sans}`, color: failed ? style.failed : style.secondary, max: width });
}
