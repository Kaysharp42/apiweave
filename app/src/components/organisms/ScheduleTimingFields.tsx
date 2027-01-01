import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import { Input } from "../atoms/Input";
import { Select } from "../atoms/Select";
import { FormField } from "../molecules/FormField";
import { parseMinute, parseTime } from "../../utils/scheduleTiming";

interface ScheduleTimingFieldsProps {
  readonly every: ScheduleTiming["every"];
  readonly weekday: number;
  readonly time: string;
  readonly minute: string;
  readonly onEveryChange: (next: ScheduleTiming["every"]) => void;
  readonly onWeekdayChange: (next: number) => void;
  readonly onTimeChange: (next: string) => void;
  readonly onMinuteChange: (next: string) => void;
}

const RUNS_OPTIONS = [
  ["hour", "Every hour"],
  ["day", "Every day"],
  ["weekday", "Every weekday"],
  ["week", "Every week"],
].map(([value, label]) => ({ value, label }));

const WEEKDAY_OPTIONS = [
  ["1", "Monday"],
  ["2", "Tuesday"],
  ["3", "Wednesday"],
  ["4", "Thursday"],
  ["5", "Friday"],
  ["6", "Saturday"],
  ["0", "Sunday"],
].map(([value, label]) => ({ value, label }));

/** When a project schedule runs: hourly, daily, weekdays or one weekday. */
export function ScheduleTimingFields({
  every,
  weekday,
  time,
  minute,
  onEveryChange,
  onWeekdayChange,
  onTimeChange,
  onMinuteChange,
}: ScheduleTimingFieldsProps) {
  const timeError =
    every !== "hour" && parseTime(time) === null ? "Choose a time" : undefined;
  const minuteValid = parseMinute(minute) !== null;
  const minuteError =
    every === "hour" && !minuteValid ? "Enter a minute from 0 to 59" : undefined;

  return (
    <>
      <FormField label="Runs">
        <Select
          value={every}
          onChange={(event) =>
            onEveryChange(event.target.value as ScheduleTiming["every"])
          }
        >
          {RUNS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </FormField>
      {every === "week" && (
        <FormField label="Day">
          <Select
            value={String(weekday)}
            onChange={(event) => onWeekdayChange(Number(event.target.value))}
          >
            {WEEKDAY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      {every === "hour" ? (
        <FormField label="Minute">
          <Input
            type="number"
            min={0}
            max={59}
            value={minute}
            {...(minuteError !== undefined ? { error: minuteError } : {})}
            onChange={(event) => onMinuteChange(event.target.value)}
          />
        </FormField>
      ) : (
        <FormField label="Time">
          <Input
            type="time"
            value={time}
            {...(timeError !== undefined ? { error: timeError } : {})}
            onChange={(event) => onTimeChange(event.target.value)}
          />
        </FormField>
      )}
    </>
  );
}
