import { decodeFootage } from "@shared/browser/footage_file";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import type { FilmPage } from "../types/FilmPage";
import { apiweave } from "./apiweaveClient";

async function loadArtifact(workspaceId: string, artifactId: string): Promise<Uint8Array> {
  const { base64 } = await apiweave.runs.getArtifact(workspaceId, artifactId);
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** `width` keeps a long step's many pictures small in memory; left out, they are decoded as they are. */
function decodeImage(jpeg: Uint8Array, width?: number): Promise<ImageBitmap> {
  const size = width === undefined ? {} : { resizeWidth: width, resizeQuality: "high" as const };
  return createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }), size);
}

async function loadScreenshot(workspaceId: string, step: RunFilmStep): Promise<ImageBitmap | null> {
  if (step.screenshotId === null) return null;
  try {
    return await decodeImage(await loadArtifact(workspaceId, step.screenshotId));
  } catch {
    return null;
  }
}

async function loadFootage(workspaceId: string, step: RunFilmStep, width?: number): Promise<FilmPage | null> {
  if (step.footageId === null) return null;
  try {
    const { durationMs, frames, start, points } = decodeFootage(await loadArtifact(workspaceId, step.footageId));
    const images = await Promise.all(frames.map(({ jpeg }) => decodeImage(jpeg, width)));
    return { durationMs, start, points, frames: frames.map(({ atMs }, index) => ({ atMs, image: images[index]! })) };
  } catch {
    return null;
  }
}

/**
 * A browser step's page: its footage ending on its sharper screenshot, or
 * either alone when the other is no longer kept. Null when neither is.
 */
export async function loadFilmPage(workspaceId: string, step: RunFilmStep, width?: number): Promise<FilmPage | null> {
  const [footage, screenshot] = await Promise.all([loadFootage(workspaceId, step, width), loadScreenshot(workspaceId, step)]);
  if (screenshot === null) return footage;
  if (footage === null) return { durationMs: 0, frames: [{ atMs: 0, image: screenshot }], start: null, points: [] };
  return { ...footage, frames: [...footage.frames, { atMs: footage.durationMs, image: screenshot }] };
}

/** Frees the pictures at once; a page left to the garbage collector holds megabytes until it runs. */
export function closeFilmPage(page: FilmPage | null): void {
  for (const { image } of page?.frames ?? []) image.close();
}
