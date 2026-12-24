import { useEffect, useRef, useState } from "react";
import type { FilmCanvasProps } from "../../types/FilmCanvasProps";
import { drawFilm } from "../../utils/drawFilm";
import { FILM_HEIGHT, FILM_WIDTH } from "../../utils/filmShapes";

/** Draws the film at the size it is shown, so its text stays sharp. */
export function FilmCanvas({ picture, timeMs, label }: FilmCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(FILM_WIDTH);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const observer = new ResizeObserver(() => {
      if (canvas.clientWidth > 0) setWidth(Math.round(canvas.clientWidth * window.devicePixelRatio));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (context) drawFilm(context, picture, timeMs);
  }, [picture, timeMs, width]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      width={width}
      height={Math.round((width * FILM_HEIGHT) / FILM_WIDTH)}
      // Sized by whichever of the dialog's width and the window's height runs out first.
      className="mx-auto block aspect-video w-full max-w-[calc((90vh-13rem)*16/9)] rounded-(--aw-radius-lg)"
    />
  );
}
