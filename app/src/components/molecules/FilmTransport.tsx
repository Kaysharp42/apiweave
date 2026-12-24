import { useEffect, useRef } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import type { SegmentedOption } from "../../types";
import type { FilmTransportProps } from "../../types/FilmTransportProps";
import { IconButton } from "../atoms/IconButton";
import { Segmented } from "./Segmented";

const SPEEDS: readonly SegmentedOption<string>[] = [
  { value: "0.5", label: "0.5×" },
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "4", label: "4×" },
];

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Play, step, time and speed. Play takes the focus as it appears. */
export function FilmTransport({ player, totalMs, onPrevious, onNext }: FilmTransportProps) {
  const playRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    playRef.current?.querySelector("button")?.focus();
  }, []);

  return (
    <>
      <div className="flex items-center gap-1">
        <IconButton onClick={onPrevious} tooltip="Previous step (←)" aria-label="Previous step">
          <SkipBack className="h-4 w-4" />
        </IconButton>
        <span ref={playRef} className="contents">
          <IconButton onClick={player.toggle} variant="primary" tooltip={player.playing ? "Pause (space)" : "Play (space)"} aria-label={player.playing ? "Pause" : "Play"}>
            {player.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </IconButton>
        </span>
        <IconButton onClick={onNext} tooltip="Next step (→)" aria-label="Next step">
          <SkipForward className="h-4 w-4" />
        </IconButton>
      </div>
      <span className="text-xs text-text-secondary tabular-nums">
        {clock(player.timeMs)} / {clock(totalMs)}
      </span>
      <Segmented options={SPEEDS} value={String(player.speed)} onChange={(value) => player.setSpeed(Number(value))} ariaLabel="Speed" size="sm" />
    </>
  );
}
