import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatRunDuration,
  formatRunRelativeTime,
} from "./formatRunTime";

const NOW = new Date("2026-09-16T12:00:00.000Z");

function ago(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString();
}

describe("formatRunRelativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function freeze(): void {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  }

  it("reads the last minute as Just now", () => {
    freeze();
    expect(formatRunRelativeTime(ago(30_000))).toBe("Just now");
  });

  it("counts minutes and hours in singular and plural", () => {
    freeze();
    expect(formatRunRelativeTime(ago(60_000))).toBe("1 minute ago");
    expect(formatRunRelativeTime(ago(5 * 60_000))).toBe("5 minutes ago");
    expect(formatRunRelativeTime(ago(3_600_000))).toBe("1 hour ago");
    expect(formatRunRelativeTime(ago(2 * 3_600_000))).toBe("2 hours ago");
  });

  it("counts days up to a week, then shows an absolute time", () => {
    freeze();
    expect(formatRunRelativeTime(ago(86_400_000))).toBe("1 day ago");
    expect(formatRunRelativeTime(ago(6 * 86_400_000))).toBe("6 days ago");

    const old = ago(8 * 86_400_000);
    const date = new Date(old);
    expect(formatRunRelativeTime(old)).toBe(
      date.toLocaleDateString() +
        " " +
        date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    );
  });
});

describe("formatRunDuration", () => {
  it("dashes a missing or zero duration", () => {
    expect(formatRunDuration(null)).toBe("—");
    expect(formatRunDuration(undefined)).toBe("—");
    expect(formatRunDuration(0)).toBe("—");
  });

  it("keeps milliseconds under a second and shows seconds to two places", () => {
    expect(formatRunDuration(3)).toBe("3ms");
    expect(formatRunDuration(999)).toBe("999ms");
    expect(formatRunDuration(1000)).toBe("1.00s");
    expect(formatRunDuration(1234)).toBe("1.23s");
  });
});
