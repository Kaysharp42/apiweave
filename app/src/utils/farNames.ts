import type { DetailLevel } from "../types/DetailLevel";

/** The size a step's name keeps on screen as the canvas zooms out, until it reaches its largest size on the canvas. */
const FAR_NAME_SCREEN_PX = 11;
const FAR_NAME_MIN = 13;
const FAR_NAME_MAX = 32;

/** Below this many pixels on screen a name no longer reads as words. */
export const READABLE_NAME_PX = 8;

/** A step's name size in canvas pixels at this zoom. */
export function farNameSize(zoom: number): number {
  return Math.min(Math.max(FAR_NAME_MIN, FAR_NAME_SCREEN_PX / zoom), FAR_NAME_MAX);
}

/** How tall a step's name is on screen at this zoom. */
export function nameOnScreen(zoom: number): number {
  return farNameSize(zoom) * zoom;
}

/** The smallest zoom at which a step shows everything, and its name. */
const FULL_DETAIL_ZOOM = 0.62;
const NAME_DETAIL_ZOOM = 0.2;
/** How far past a limit the zoom must climb to bring detail back, so it cannot flicker there. */
const DETAIL_MARGIN = 0.02;

/** How much a step shows at this zoom, given what it showed before. */
export function detailLevel(
  zoom: number,
  previous: DetailLevel | undefined,
): DetailLevel {
  const full =
    previous && previous !== "full"
      ? FULL_DETAIL_ZOOM + DETAIL_MARGIN
      : FULL_DETAIL_ZOOM;
  const name =
    previous === "block" ? NAME_DETAIL_ZOOM + DETAIL_MARGIN : NAME_DETAIL_ZOOM;
  if (zoom >= full) return "full";
  return zoom >= name ? "name" : "block";
}
