import type { CanvasSource as VideoSource } from "mediabunny";
import type { FilmExportOptions } from "../types/FilmExportOptions";
import type { FilmFile } from "../types/FilmFile";
import { drawFilm } from "./drawFilm";
import { closeFilmPage } from "./filmPages";
import { pictureStep } from "./filmScene";

const WIDTH = 1920;
const HEIGHT = 1080;
const FRAMES_PER_SECOND = 30;
/** Longest stretch of work before the window gets a turn, so Cancel answers. */
const WORK_MS = 40;

/** This computer has no encoder for any format the export writes. */
export class NoVideoEncoderError extends Error {}

/** Lets the window handle input and paint. Unlike a timer, not slowed when the window is hidden. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** Draws every frame and hands it to the encoder, scene by scene. */
async function addScenes(
  source: VideoSource,
  context: OffscreenCanvasRenderingContext2D,
  { picture, loadPage, signal, onProgress }: FilmExportOptions,
): Promise<void> {
  const { film, timeline } = picture;
  const frames = Math.ceil((timeline.totalMs / 1000) * FRAMES_PER_SECOND);
  let frame = 0;
  let worked = performance.now();
  for (const scene of timeline.scenes) {
    // One step's pictures at a time: a run can have hundreds, each megabytes once decoded.
    const step = pictureStep(film, scene);
    const page = step === null ? null : await loadPage(step);
    const pages = new Map(step === null ? [] : [[step.id, page]]);
    const end = scene.startMs + scene.lengthMs;
    for (; frame < frames && (frame * 1000) / FRAMES_PER_SECOND < end; frame += 1) {
      drawFilm(context, { ...picture, pages }, (frame * 1000) / FRAMES_PER_SECOND);
      await source.add(frame / FRAMES_PER_SECOND, 1 / FRAMES_PER_SECOND);
      if (performance.now() - worked > WORK_MS) {
        onProgress(frame / frames);
        await breathe();
        worked = performance.now();
      }
      signal.throwIfAborted();
    }
    closeFilmPage(page);
  }
}

/**
 * Makes the video file: every frame drawn by the function the player uses, then
 * encoded by the browser. MP4 where H.264 can be encoded, since every player
 * and slide editor opens it; WebM where it cannot.
 */
export async function exportFilm(options: FilmExportOptions): Promise<FilmFile> {
  // Loaded only when someone saves a video.
  const { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, Quality, WebMOutputFormat } =
    await import("mediabunny");
  const quality = new Quality("high");
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "vp8"], { width: WIDTH, height: HEIGHT, quality });
  if (codec === null) throw new NoVideoEncoderError();
  const { signal } = options;
  signal.throwIfAborted();

  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  const context = canvas.getContext("2d", { alpha: false })!;
  const target = new BufferTarget();
  const output = new Output({ format: codec === "avc" ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
  const source = new CanvasSource(canvas, { codec, quality });
  output.addVideoTrack(source, { frameRate: FRAMES_PER_SECOND });

  try {
    await output.start();
    await addScenes(source, context, options);
    await output.finalize();
  } catch (error) {
    if (output.state !== "finalized") await output.cancel();
    throw error;
  }
  signal.throwIfAborted();
  return { blob: new Blob([target.buffer!], { type: output.format.mimeType }), extension: output.format.fileExtension };
}
