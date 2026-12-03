import { Fragment } from "react";
import { Kbd } from "../atoms/Kbd";
import { Modal } from "../molecules/Modal";
import type { KeyboardShortcutsHelpProps } from "../../types/KeyboardShortcutsHelpProps";
import type { KeyboardShortcut } from "../../types";
import {
  KEYBOARD_SHORTCUTS,
  chordKeys,
} from "../../constants/keyboardShortcuts";

const GROUPS: ReadonlyArray<KeyboardShortcut["group"]> = [
  "General",
  "Tabs",
  "Panels",
  "Canvas",
  "Node editor",
];

export function KeyboardShortcutsHelp({
  open,
  onClose,
}: KeyboardShortcutsHelpProps) {
  return (
    <Modal isOpen={open} onClose={onClose} title="Keyboard shortcuts" size="md">
      <div className="space-y-5 py-2">
        <p className="text-xs text-text-secondary">
          Node copy/paste shortcuts are context-aware. When typing or selecting
          text in editors/modals, native text copy/paste is used instead of node
          copy/paste.
        </p>
        {GROUPS.map((group) => (
          <div key={group}>
            <h3 className="text-xs font-semibold text-text-secondary mb-2">
              {group}
            </h3>
            <div className="space-y-1">
              {KEYBOARD_SHORTCUTS.filter((s) => s.group === group).map(
                (shortcut) => (
                  <div
                    key={shortcut.action}
                    className="flex items-center justify-between py-1.5 px-2 rounded-(--aw-radius-md) hover:bg-surface-hover transition-colors motion-reduce:transition-none"
                  >
                    <span className="text-body text-text-primary">
                      {shortcut.description}
                    </span>
                    <div className="flex items-center gap-1">
                      {shortcut.chords.map((chord, chordIndex) => (
                        <Fragment key={chordKeys(chord).join("+")}>
                          {chordIndex > 0 && (
                            <span className="px-1 text-xs text-text-muted">
                              or
                            </span>
                          )}
                          {chordKeys(chord).map((key, keyIndex) => (
                            <Fragment key={key}>
                              {keyIndex > 0 && (
                                <span className="text-xs text-text-muted">
                                  +
                                </span>
                              )}
                              <Kbd className="inline-flex min-w-[24px] items-center justify-center rounded-(--aw-radius-sm) border border-border bg-surface-overlay px-1.5 py-0.5 text-text-primary">
                                {key}
                              </Kbd>
                            </Fragment>
                          ))}
                        </Fragment>
                      ))}
                    </div>
                  </div>
                ),
              )}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
