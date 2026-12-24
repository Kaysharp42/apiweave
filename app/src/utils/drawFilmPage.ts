import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmBox } from "../types/FilmBox";
import type { FilmContext } from "../types/FilmContext";
import type { FilmPage } from "../types/FilmPage";
import type { FilmStyle } from "../types/FilmStyle";
import { sceneTimeOf } from "./filmFootage";
import { clamp, ease, roundRect, STAGE, text } from "./filmShapes";

/** A browser step's scene: the page in a browser window, and the pointer that worked it. */

const BAR_HEIGHT = 30;
/** The page keeps the shape it was recorded in. */
const PAGE_HEIGHT = STAGE.height - BAR_HEIGHT;
const PAGE_WIDTH = (PAGE_HEIGHT * 16) / 9;
const WINDOW: FilmBox = { x: STAGE.x + (STAGE.width - PAGE_WIDTH) / 2, y: STAGE.y, width: PAGE_WIDTH, height: STAGE.height };
const PAGE: FilmBox = { x: WINDOW.x, y: WINDOW.y + BAR_HEIGHT, width: PAGE_WIDTH, height: PAGE_HEIGHT };

const TRAVEL_MS = 550;
const PRESS_MS = 450;
/** Where the pointer waits on a page nothing has pointed at yet. */
const REST = { x: 0.5, y: 0.56 };

type Place = { readonly x: number; readonly y: number };
type Target = Place & { readonly at: number; readonly box?: FilmBox };

/** A browser window showing `address`, with whatever `drawPage` draws as its page. */
export function drawWindow(ctx: FilmContext, style: FilmStyle, address: string | null, failed: boolean, drawPage: () => void): void {
  ctx.save();
  roundRect(ctx, WINDOW);
  ctx.clip();
  ctx.fillStyle = style.panel;
  ctx.fillRect(WINDOW.x, WINDOW.y, WINDOW.width, WINDOW.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(PAGE.x, PAGE.y, PAGE.width, PAGE.height);
  ctx.clip();
  drawPage();
  ctx.restore();
  ctx.fillStyle = style.raised;
  ctx.fillRect(WINDOW.x, WINDOW.y, WINDOW.width, BAR_HEIGHT);
  ctx.fillStyle = style.border;
  for (const dot of [0, 1, 2]) {
    ctx.beginPath();
    ctx.arc(WINDOW.x + 18 + dot * 16, WINDOW.y + BAR_HEIGHT / 2, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (address !== null) {
    const field = { x: WINDOW.x + WINDOW.width * 0.2, y: WINDOW.y + 5, width: WINDOW.width * 0.6, height: BAR_HEIGHT - 10 };
    roundRect(ctx, field, 6);
    ctx.fillStyle = style.ground;
    ctx.fill();
    text(ctx, address, field.x + field.width / 2, field.y + 14.5, { font: `400 13px ${style.mono}`, color: style.secondary, max: field.width - 24, align: "center" });
  }
  ctx.restore();
  roundRect(ctx, WINDOW);
  ctx.strokeStyle = failed ? style.failed : style.border;
  ctx.lineWidth = failed ? 3 : 1;
  ctx.stroke();
}

/** A message in the window of a step no picture is kept for. */
export function drawNoPage(ctx: FilmContext, style: FilmStyle, message: string): void {
  text(ctx, message, PAGE.x + PAGE.width / 2, PAGE.y + PAGE.height / 2, { font: `400 19px ${style.sans}`, color: style.secondary, max: PAGE.width - 80, align: "center" });
}

/**
 * The step's page as it was `elapsed` into its scene, with the pointer. The
 * whole page stays in view: moving in on the pointer would hide what happens
 * elsewhere on it, such as a message in a corner.
 */
export function drawPage(ctx: FilmContext, style: FilmStyle, step: RunFilmStep, page: FilmPage, elapsed: number, lengthMs: number, still: boolean): void {
  const sceneTime = sceneTimeOf(page, step, lengthMs);
  const { image } = page.frames.findLast((frame) => sceneTime(frame.atMs) <= elapsed) ?? page.frames[0]!;
  ctx.drawImage(image, PAGE.x, PAGE.y, PAGE.width, PAGE.height);
  const targets = page.points.map((point): Target => ({ at: sceneTime(point.atMs), x: point.x, y: point.y, ...(point.box === undefined ? {} : { box: point.box }) }));
  const pointer = pointerAt(targets, page.start ?? (targets.length > 0 ? REST : null), elapsed);
  if (pointer === null) return;
  if (!still) for (const target of targets) drawPress(ctx, style, target, elapsed);
  drawPointer(ctx, onScreen(pointer));
}

function onScreen({ x, y }: Place): Place {
  return { x: PAGE.x + x * PAGE.width, y: PAGE.y + y * PAGE.height };
}

/** Where the pointer is: resting where the last step left it, or on its way to the next place this one acts. */
function pointerAt(targets: readonly Target[], start: Place | null, elapsed: number): Place | null {
  if (start === null) return null;
  let place = start;
  let left = 0;
  for (const target of targets) {
    const leave = Math.max(left, target.at - TRAVEL_MS);
    if (elapsed < leave) break;
    const share = target.at > leave ? ease((elapsed - leave) / (target.at - leave)) : 1;
    // A slight arc, as a hand moves: straight lines read as a machine.
    const bend = Math.sin(Math.PI * share) * 0.06;
    place = {
      x: place.x + (target.x - place.x) * share + (target.y - place.y) * bend,
      y: place.y + (target.y - place.y) * share - (target.x - place.x) * bend,
    };
    left = target.at;
  }
  return place;
}

/** The element a step acts on, outlined as the pointer reaches it, and a ring as it acts. */
function drawPress(ctx: FilmContext, style: FilmStyle, target: Target, elapsed: number): void {
  const since = elapsed - target.at;
  const shown = clamp((since + 200) / 200) * (1 - clamp((since - PRESS_MS) / 400));
  if (target.box !== undefined && shown > 0) {
    const corner = onScreen(target.box);
    ctx.globalAlpha = shown;
    roundRect(ctx, { x: corner.x - 4, y: corner.y - 4, width: target.box.width * PAGE.width + 8, height: target.box.height * PAGE.height + 8 }, 7);
    ctx.strokeStyle = style.running;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const pressed = since / PRESS_MS;
  if (pressed < 0 || pressed >= 1) return;
  const { x, y } = onScreen(target);
  ctx.globalAlpha = 1 - pressed;
  ctx.fillStyle = style.running;
  ctx.beginPath();
  ctx.arc(x, y, 7 * (1 - pressed), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = style.running;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, 8 + 24 * ease(pressed), 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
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

/** White with a dark edge and a soft shadow, as pointers are: it shows on any page. */
function drawPointer(ctx: FilmContext, { x, y }: Place): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.15, 1.15);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (const [dx, dy] of POINTER_SHAPE) ctx.lineTo(dx, dy);
  ctx.closePath();
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.restore();
}
