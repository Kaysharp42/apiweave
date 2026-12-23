import { describe, expect, it } from "vitest";
import { KEYBOARD_SHORTCUTS } from "./keyboardShortcuts";

// The table is parsed from text, so the compiler no longer checks its rows.
const GROUPS = ["General", "Tabs", "Panels", "Canvas", "Node editor"];

describe("KEYBOARD_SHORTCUTS", () => {
  it("has well-formed rows with unique actions", () => {
    const actions = KEYBOARD_SHORTCUTS.map((s) => s.action);
    expect(new Set(actions).size).toBe(actions.length);
    for (const s of KEYBOARD_SHORTCUTS) {
      expect(GROUPS).toContain(s.group);
      expect(s.description).not.toBe("");
      expect(s.chords.length).toBeGreaterThan(0);
      for (const chord of s.chords) expect(chord.key).not.toBe("");
    }
  });
});
