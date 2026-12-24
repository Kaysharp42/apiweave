import { useCallback, useEffect, useRef, useState } from "react";
import type { UseFilmPlayerResult } from "../types/UseFilmPlayerResult";

/** Plays a film of `totalMs` from the start as soon as it mounts, and stops at its end. */
export function useFilmPlayer(totalMs: number): UseFilmPlayerResult {
  const [timeMs, setTimeMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const timeRef = useRef(0);

  const seek = useCallback(
    (next: number) => {
      timeRef.current = Math.min(totalMs, Math.max(0, next));
      setTimeMs(timeRef.current);
    },
    [totalMs],
  );

  // A film that got shorter leaves no time past its end.
  useEffect(() => {
    if (timeRef.current > totalMs) seek(totalMs);
  }, [totalMs, seek]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last: number | null = null;
    const tick = (now: number): void => {
      // The first frame only starts the clock; a hidden window's gap is skipped the same way.
      const elapsed = last === null ? 0 : Math.min(now - last, 250);
      last = now;
      seek(timeRef.current + elapsed * speed);
      if (timeRef.current >= totalMs) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, totalMs, seek]);

  const toggle = useCallback(() => {
    if (!playing && timeRef.current >= totalMs) seek(0);
    setPlaying(!playing);
  }, [playing, totalMs, seek]);

  const pause = useCallback(() => setPlaying(false), []);

  return { timeMs, playing, speed, setSpeed, toggle, pause, seek };
}
