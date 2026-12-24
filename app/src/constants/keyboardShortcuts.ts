import type { KeyChord, KeyboardShortcut, ShortcutAction } from "../types";

/*
 * One row per action: `<action> | <group> | <description> | <chords>`, chords
 * separated by commas and written as `+`-joined modifiers then the key, e.g.
 * `mod+shift+z`. Rows are text rather than object literals so a long run of
 * near-identical shortcuts stays a table.
 *
 * Tab switching is Control, not ⌘, on macOS too: ⌘Tab belongs to the OS app
 * switcher. Redo has Ctrl+Y as well: on Windows it is what people's hands
 * already do. Delete is handled by React Flow (`deleteKeyCode`); the Mac delete
 * key sends Backspace. Node focus needs Shift as well: plain Ctrl+arrow is word
 * navigation on Windows and Linux. The bare arrow belongs to a text field while
 * one has focus; the Alt chord works from inside one too. See NodeStepButton.
 */
const SHORTCUT_ROWS = `
newWorkflow | General | New workflow | mod+n
focusSearch | General | Find a workflow or API call on Home | /
save | General | Save workflow | mod+s
run | General | Run workflow | mod+r, f5
openCommandPalette | General | Open command palette | mod+k
showShortcutsHelp | General | Show keyboard shortcuts | ?
switchBranch | General | Switch workspace or branch | mod+shift+b
closeTab | Tabs | Close active tab | mod+w
nextTab | Tabs | Next tab | ctrl+tab
prevTab | Tabs | Previous tab | ctrl+shift+tab
toggleSidebar | Panels | Collapse or expand the sidebar | mod+b
toggleJsonEditor | Panels | Toggle JSON editor | mod+j
undo | Canvas | Undo | mod+z
redo | Canvas | Redo | mod+shift+z, mod+y
copy | Canvas | Copy selected nodes | mod+c
paste | Canvas | Paste nodes | mod+v
duplicate | Canvas | Duplicate selected nodes | mod+d
delete | Canvas | Delete selected nodes | delete, backspace
group | Canvas | Group selected nodes | mod+g
ungroup | Canvas | Ungroup selected frame | mod+shift+g
focusUp | Canvas | Select the node above | mod+shift+arrowup
focusDown | Canvas | Select the node below | mod+shift+arrowdown
focusLeft | Canvas | Select the node to the left | mod+shift+arrowleft
focusRight | Canvas | Select the node to the right | mod+shift+arrowright
previousNode | Node editor | Previous node | arrowleft, alt+arrowleft
nextNode | Node editor | Next node (pick a branch at a fork) | arrowright, alt+arrowright
`;

function parseChord(spec: string): KeyChord {
  const parts = spec.trim().split("+");
  const chord: KeyChord = { key: parts.pop() ?? "" };
  if (parts.includes("mod")) chord.modifier = "mod";
  if (parts.includes("ctrl")) chord.modifier = "ctrl";
  if (parts.includes("shift")) chord.shift = true;
  if (parts.includes("alt")) chord.alt = true;
  return chord;
}

/**
 * Every keyboard shortcut in the app. The handlers match key events against
 * this table and the help dialog, command palette and hints print it, so a
 * shortcut cannot work without being listed or be listed without working.
 */
export const KEYBOARD_SHORTCUTS: readonly KeyboardShortcut[] =
  SHORTCUT_ROWS.trim()
    .split("\n")
    .map((row) => {
      const [action = "", group = "", description = "", chords = ""] = row
        .split("|")
        .map((field) => field.trim());
      return {
        action: action as ShortcutAction,
        group: group as KeyboardShortcut["group"],
        description,
        chords: chords.split(",").map(parseChord),
      };
    });

/** Read per call rather than at load, so a test can stand in for macOS. */
export function isMac(): boolean {
  return typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
}

/** The platform's primary modifier: ⌘ on macOS, Ctrl elsewhere — never both. */
export function isPrimaryModifier(event: KeyboardEvent): boolean {
  return isMac()
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

function modifierMatches(event: KeyboardEvent, chord: KeyChord): boolean {
  if (chord.modifier === "mod") return isPrimaryModifier(event);
  if (chord.modifier === "ctrl") return event.ctrlKey && !event.metaKey;
  return !event.ctrlKey && !event.metaKey;
}

/**
 * The key a chord is compared with. A non-Latin layout types a non-ASCII
 * character (Ctrl+N is "т" on Cyrillic), so that falls back to the physical
 * key; anything ASCII keeps matching by character, which is what keeps AZERTY
 * and Dvorak right — and "?" on AZERTY, whose physical key is `KeyM`.
 */
function eventKey(event: KeyboardEvent): string | undefined {
  const key = event.key?.toLowerCase();
  const code = event.code ?? "";
  if (
    /^(?:Key[A-Z]|Digit[0-9])$/.test(code) &&
    key?.length === 1 &&
    key.charCodeAt(0) > 127
  ) {
    return code.slice(-1).toLowerCase();
  }
  return key;
}

function chordMatches(event: KeyboardEvent, chord: KeyChord): boolean {
  if (
    Boolean(event.altKey) !== Boolean(chord.alt) ||
    eventKey(event) !== chord.key
  ) {
    return false;
  }
  // "?" already took Shift to type, and "/" does on AZERTY and German
  // layouts; their key values say so.
  const shiftMatches =
    chord.key === "?" ||
    chord.key === "/" ||
    Boolean(event.shiftKey) === Boolean(chord.shift);
  return shiftMatches && modifierMatches(event, chord);
}

/** The action a key event triggers, or null. */
export function matchShortcut(event: KeyboardEvent): ShortcutAction | null {
  const match = KEYBOARD_SHORTCUTS.find((shortcut) =>
    shortcut.chords.some((chord) => chordMatches(event, chord)),
  );
  return match?.action ?? null;
}

const KEY_NAMES: Record<string, string> = {
  tab: "Tab",
  f5: "F5",
  delete: "Delete",
  backspace: "Backspace",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/** The keys of a chord as the platform names them, e.g. ["⌘", "⇧", "Z"]. */
export function chordKeys(chord: KeyChord): string[] {
  const keys: string[] = [];
  if (chord.modifier === "mod") keys.push(isMac() ? "⌘" : "Ctrl");
  if (chord.modifier === "ctrl") keys.push(isMac() ? "⌃" : "Ctrl");
  if (chord.alt) keys.push(isMac() ? "⌥" : "Alt");
  if (chord.shift) keys.push(isMac() ? "⇧" : "Shift");
  keys.push(KEY_NAMES[chord.key] ?? chord.key.toUpperCase());
  return keys;
}

/** The keys of an action's primary chord. */
export function shortcutKeys(action: ShortcutAction): string[] {
  const chord = KEYBOARD_SHORTCUTS.find((s) => s.action === action)?.chords[0];
  return chord ? chordKeys(chord) : [];
}

/** An action's primary chord as one label: "⌘S" on macOS, "Ctrl+S" elsewhere. */
export function shortcutLabel(action: ShortcutAction): string {
  return shortcutKeys(action).join(isMac() ? "" : "+");
}
