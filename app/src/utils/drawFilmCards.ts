import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmPart } from "@shared/types/RunFilmPart";
import type { FilmContext } from "../types/FilmContext";
import type { FilmMark } from "../types/FilmMark";
import type { FilmPicture } from "../types/FilmPicture";
import type { FilmScene } from "../types/FilmScene";
import type { FilmStyle } from "../types/FilmStyle";
import { pictureStep } from "./filmScene";
import { dateText, drawMark, durationText, ease, FILM_HEIGHT, FILM_WIDTH, MARGIN, text } from "./filmShapes";

/** A film's first and last cards. Both give the result: whoever watches three seconds has it. */

const LEFT = MARGIN * 3;
const WIDTH = FILM_WIDTH - LEFT * 2;

const HEADLINES: Readonly<Record<RunFilm["status"], string>> = {
  completed: "Passed",
  failed: "Failed",
  cancelled: "Cancelled before the end",
  interrupted: "Interrupted before the end",
};

type Entry = Pick<RunFilmPart, "name" | "outcome" | "note">;

/** What the film counts: a run's steps, or a project's workflows. */
function entriesOf(film: RunFilm): readonly Entry[] {
  return film.project === null ? film.steps : film.parts;
}

function headlineColor(film: RunFilm, style: FilmStyle): string {
  return film.status === "completed" ? style.passed : film.status === "failed" ? style.failed : style.text;
}

/** The project's name, once the film was given a title of its own. */
export function projectFact(film: RunFilm): string | null {
  return film.title === film.project ? null : film.project;
}

function tookText(film: RunFilm): string | null {
  return film.durationMs === null ? null : `took ${durationText(film.durationMs)}`;
}

export function drawOpening(ctx: FilmContext, { film, style }: FilmPicture, elapsed: number): void {
  const entries = entriesOf(film);
  const count = (outcome: Entry["outcome"]): number => entries.filter((entry) => entry.outcome === outcome).length;
  ctx.globalAlpha = ease(elapsed / 600);
  text(ctx, film.title, LEFT, 318, { font: `600 58px ${style.sans}`, color: style.text, max: WIDTH });

  const mark: FilmMark = film.status === "completed" ? "passed" : film.status === "failed" ? "failed" : "not-run";
  drawMark(ctx, style, mark, LEFT + 13, 371, 13);
  const headline = text(ctx, HEADLINES[film.status], LEFT + 38, 382, { font: `600 30px ${style.sans}`, color: headlineColor(film, style) });
  const counts = [
    `${count("passed")} passed`,
    ...(count("failed") > 0 ? [`${count("failed")} failed`] : []),
    ...(count("not-run") > 0 ? [`${count("not-run")} did not run`] : []),
  ].join("  ·  ");
  text(ctx, `${film.project === null ? "Steps" : "Workflows"}: ${counts}`, LEFT + 38 + headline + 24, 381, {
    font: `400 22px ${style.sans}`,
    color: style.secondary,
    max: WIDTH - headline - 62,
  });

  const facts = [projectFact(film), film.environmentName, dateText(film.startedAt), tookText(film)].filter(Boolean).join("  ·  ");
  text(ctx, facts, LEFT, 434, { font: `400 21px ${style.sans}`, color: style.secondary, max: WIDTH });
  ctx.globalAlpha = 1;
}

/** What worked, what failed and why, and what was not reached, beside the page a browser step failed on. */
export function drawClosing(ctx: FilmContext, { film, style, leftOut, pages }: FilmPicture, scene: FilmScene, elapsed: number): void {
  const entries = entriesOf(film);
  const of = (outcome: Entry["outcome"]): readonly Entry[] => entries.filter((entry) => entry.outcome === outcome);
  const failed = of("failed");
  const notRun = of("not-run");
  ctx.globalAlpha = ease(elapsed / 600);
  text(ctx, HEADLINES[film.status], LEFT, 112, { font: `600 46px ${style.sans}`, color: headlineColor(film, style), max: WIDTH });
  text(ctx, [film.title, projectFact(film), film.environmentName, dateText(film.startedAt)].filter(Boolean).join("  ·  "), LEFT, 148, {
    font: `400 20px ${style.sans}`,
    color: style.secondary,
    max: WIDTH,
  });

  const checks = film.steps.flatMap((step) => step.checks).filter((check) => check.outcome !== "skipped");
  const figures: [FilmMark | null, string, string][] = [
    ["passed", String(of("passed").length), film.project === null ? "steps passed" : "workflows passed"],
    ["failed", String(failed.length), "failed"],
    ["not-run", String(notRun.length), "did not run"],
    ...(checks.length === 0 ? [] : [[null, `${checks.filter((check) => check.outcome === "passed").length} of ${checks.length}`, "checks passed"] as [null, string, string]]),
    ...(film.durationMs === null ? [] : [[null, durationText(film.durationMs), "from start to end"] as [null, string, string]]),
  ];
  figures.forEach(([mark, figure, words], column) => {
    const x = LEFT + column * 218;
    if (mark !== null) drawMark(ctx, style, mark, x + 13, 223, 13);
    text(ctx, figure, x + (mark === null ? 0 : 40), 236, { font: `600 38px ${style.sans}`, color: style.text });
    text(ctx, words, x, 268, { font: `400 18px ${style.sans}`, color: style.secondary });
  });

  // The page a browser step failed on takes the right half; the lists keep the left.
  const pictured = pictureStep(film, scene);
  const page = pictured === null ? null : pages.get(pictured.id);
  const listWidth = page ? 520 : WIDTH;
  if (page && pictured !== null) {
    const image = page.frames.at(-1)!.image;
    const box = { x: LEFT + listWidth + 36, y: 316, width: WIDTH - listWidth - 36, height: 0 };
    const height = (box.width * image.height) / image.width;
    ctx.drawImage(image, box.x, box.y, box.width, height);
    ctx.strokeStyle = style.failed;
    ctx.lineWidth = 2;
    ctx.strokeRect(box.x, box.y, box.width, height);
    text(ctx, `The page when ${pictured.name} failed`, box.x, box.y + height + 26, { font: `400 16px ${style.sans}`, color: style.secondary, max: box.width });
  }

  let y = 334;
  const line = (mark: FilmMark, name: string, note: string | null, color: string): void => {
    drawMark(ctx, style, mark, LEFT + 9, y - 6, 9);
    // Beside the page there is no room for both on one line.
    const nameWidth = text(ctx, name, LEFT + 32, y, { font: `600 19px ${style.sans}`, color: style.text, max: page ? listWidth - 32 : listWidth * 0.4 });
    if (note !== null && page) text(ctx, note, LEFT + 32, (y += 26), { font: `400 17px ${style.sans}`, color, max: listWidth - 32 });
    else if (note !== null) text(ctx, note, LEFT + 32 + nameWidth + 16, y, { font: `400 18px ${style.sans}`, color, max: listWidth - nameWidth - 48 });
    y += 36;
  };
  if (film.note !== null) {
    text(ctx, film.note, LEFT, y, { font: `400 19px ${style.sans}`, color: style.failed, max: listWidth });
    y += 40;
  }
  for (const entry of failed.slice(0, 4)) line("failed", entry.name, entry.note, style.failed);
  if (failed.length > 4) line("failed", `${failed.length - 4} more failed`, null, style.failed);
  const listRest = (mark: "passed" | "not-run", listed: readonly Entry[], words: string): void => {
    const room = Math.max(0, Math.floor((FILM_HEIGHT - 96 - y) / (page ? 62 : 36)));
    if (room === 0) return;
    const fitting = listed.length > room ? listed.slice(0, room - 1) : listed;
    for (const entry of fitting) line(mark, entry.name, entry.note, style.secondary);
    if (fitting.length < listed.length) line(mark, `${listed.length - fitting.length} more ${words}`, null, style.secondary);
  };
  listRest("not-run", notRun, "did not run");
  // A run's passed steps were all just shown; a project's workflows are the scoreboard.
  if (film.project !== null) listRest("passed", of("passed"), "passed");

  const remark = closingRemark(film, leftOut);
  if (remark !== null) text(ctx, remark, LEFT, FILM_HEIGHT - 44, { font: `400 16px ${style.sans}`, color: style.secondary, max: WIDTH - 140 });
  ctx.globalAlpha = 1;
}

function closingRemark(film: RunFilm, leftOut: readonly RunFilmPart[]): string | null {
  if (leftOut.length > 0) return leftOutText(leftOut);
  if (film.project !== null) return null;
  if (!film.versionKept) return "The version of the workflow that ran is no longer kept, so steps that did not run are not listed.";

  const ran = film.steps.filter((step) => step.outcome !== "not-run");
  if (ran.length < 2) return null;
  const slowest = ran.reduce((best, step) => step.durationMs > best.durationMs ? step : best);
  return slowest.durationMs > 0 ? `Slowest step: ${slowest.name}, ${durationText(slowest.durationMs)}` : null;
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
