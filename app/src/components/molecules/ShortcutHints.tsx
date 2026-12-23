import { Fragment } from "react";
import { Kbd } from "../atoms/Kbd";
import { shortcutKeys } from "../../constants/keyboardShortcuts";
import type { ShortcutAction, ShortcutHintsProps } from "../../types";

// Only shortcuts that work on Home, where this row lives: the tab shortcuts
// belong to the canvas.
const HINTS: ReadonlyArray<[ShortcutAction, string]> = [
  ["newWorkflow", "New"],
  ["focusSearch", "Search"],
  ["openCommandPalette", "Commands"],
  ["toggleSidebar", "Sidebar"],
  ["showShortcutsHelp", "Shortcuts"],
];

/** The row of key hints for the shortcuts that work on Home. */
export function ShortcutHints({ className = "", withSearch = false }: ShortcutHintsProps) {
  const hints = withSearch ? HINTS : HINTS.filter(([action]) => action !== "focusSearch");
  return (
    <div
      className={[
        "flex flex-wrap justify-end gap-x-4 gap-y-1 text-2xs text-text-secondary",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {hints.map(([action, label]) => (
        <span
          key={action}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap"
        >
          {shortcutKeys(action).map((key, index) => (
            <Fragment key={key}>
              {index > 0 && <span>+</span>}
              <Kbd className="inline-flex items-center justify-center rounded-(--aw-radius-sm) border border-border bg-surface-overlay px-1.5 py-0.5 text-text-secondary">
                {key}
              </Kbd>
            </Fragment>
          ))}
          <span className="ml-0.5">{label}</span>
        </span>
      ))}
    </div>
  );
}
