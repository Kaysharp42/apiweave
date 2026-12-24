import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { FilmExportOptions } from "../types/FilmExportOptions";
import type { FilmFile } from "../types/FilmFile";
import type { FilmPicture } from "../types/FilmPicture";

vi.mock("../utils/exportFilm", () => ({ exportFilm: vi.fn(), NoVideoEncoderError: class extends Error {} }));
vi.mock("../utils/downloadFile", () => ({ downloadBlob: vi.fn() }));
vi.mock("../utils/filmPages", () => ({ loadFilmPage: vi.fn() }));

import { downloadBlob } from "../utils/downloadFile";
import { exportFilm } from "../utils/exportFilm";
import { useFilmExport } from "./useFilmExport";

const picture = { film: { id: "run-1", project: null, title: "Checkout: staging", startedAt: "2026-12-24T09:12:00.000Z" } } as FilmPicture;
const file: FilmFile = { blob: new Blob(["video"]), extension: ".mp4" };

beforeEach(() => vi.clearAllMocks());

it("stays cancelled when the export reports once more, then saves the next one", async () => {
  let options!: FilmExportOptions;
  let stop!: (reason: unknown) => void;
  vi.mocked(exportFilm).mockImplementationOnce((given) => {
    options = given;
    return new Promise((_resolve, reject) => {
      stop = reject;
    });
  });
  const { result } = renderHook(() => useFilmExport(picture, "ws-1"));

  act(() => result.current.save());
  act(() => options.onProgress(0.03));
  expect(result.current.progress).toBe(0.03);
  act(() => result.current.cancel());
  await act(async () => {
    options.onProgress(0.04);
    stop(options.signal.reason);
  });

  expect(options.signal.aborted).toBe(true);
  expect([result.current.progress, result.current.error]).toEqual([null, null]);
  expect(downloadBlob).not.toHaveBeenCalled();

  vi.mocked(exportFilm).mockResolvedValueOnce(file);
  await act(async () => result.current.save());
  expect(downloadBlob).toHaveBeenCalledExactlyOnceWith("checkout-staging-2026-12-24.mp4", file.blob);
});
