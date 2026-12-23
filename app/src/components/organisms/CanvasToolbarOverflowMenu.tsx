import {
  Code,
  Command,
  FolderInput,
  Frame,
  Globe,
  ListChecks,
  MoreHorizontal,
  Redo2,
  Undo2,
  Ungroup,
  Upload,
} from "lucide-react";
import {
  Menu,
  MenuButton,
  MenuItems,
  MenuSeparator,
} from "@headlessui/react";
import { Button } from "../atoms/Button";
import { shortcutLabel } from "../../constants/keyboardShortcuts";
import { CanvasToolbarMenuItem } from "./CanvasToolbarMenuItem";
import type { CanvasToolbarOverflowMenuProps } from "../../types";

/** The toolbar's `⋯` menu: whatever the current density could not keep inline. */
export function CanvasToolbarOverflowMenu(
  props: CanvasToolbarOverflowMenuProps,
) {
  const { showStructureInline, showRunsInline, showSecondaryInline } = props;
  return (
    <Menu>
      {/* `p-0!` rather than `p-0`: Button's size class sets
          `padding-inline` after `padding`, so a plain `p-0` leaves the
          32px box with 8px of content and squeezes the glyph. */}
      <MenuButton
        as={Button}
        variant="ghost"
        size="md"
        aria-label="More actions"
        className="w-8 p-0!"
      >
        <MoreHorizontal className="h-4 w-4 shrink-0" />
      </MenuButton>

      <MenuItems
        anchor="bottom start"
        aria-label="More actions"
        className="z-50 min-w-[180px] overflow-hidden p-1 focus:outline-hidden rounded-(--aw-radius-lg) bg-surface-float shadow-float"
      >
        {!showStructureInline && (
          <>
            <CanvasToolbarMenuItem
              icon={Undo2}
              label="Undo"
              shortcut={shortcutLabel("undo")}
              disabled={!props.canUndo}
              onSelect={props.onUndo}
            />
            <CanvasToolbarMenuItem
              icon={Redo2}
              label="Redo"
              shortcut={shortcutLabel("redo")}
              disabled={!props.canRedo}
              onSelect={props.onRedo}
            />
            <CanvasToolbarMenuItem
              icon={Frame}
              label="Frame selection"
              shortcut={shortcutLabel("group")}
              disabled={!props.canGroup}
              onSelect={props.onGroup}
            />
            <CanvasToolbarMenuItem
              icon={Ungroup}
              label="Ungroup selection"
              shortcut={shortcutLabel("ungroup")}
              disabled={!props.canUngroup}
              onSelect={props.onUngroup}
            />
            <MenuSeparator className="h-px bg-border" />
          </>
        )}
        {!showSecondaryInline && (
          <>
            <CanvasToolbarMenuItem
              icon={Command}
              label="Command palette"
              shortcut={shortcutLabel("openCommandPalette")}
              onSelect={props.onCommandPalette}
            />
            {!showRunsInline && (
              <CanvasToolbarMenuItem
                icon={ListChecks}
                label="Runs"
                onSelect={props.onRuns}
              />
            )}
            <CanvasToolbarMenuItem
              icon={Code}
              label="JSON editor"
              shortcut={shortcutLabel("toggleJsonEditor")}
              onSelect={props.onJsonEditor}
            />
            <CanvasToolbarMenuItem
              icon={Upload}
              label="Import nodes"
              onSelect={props.onImport}
            />
            {/* Only under items: at the labelled density Move to project…
                is the menu's sole entry, and a rule above it divides nothing. */}
            <MenuSeparator className="h-px bg-border" />
          </>
        )}
        <CanvasToolbarMenuItem
          icon={FolderInput}
          label="Move to project…"
          onSelect={props.onMoveToProject}
        />
        <CanvasToolbarMenuItem
          icon={Globe}
          label="Browser for this workflow…"
          onSelect={props.onBrowserSettings}
        />
      </MenuItems>
    </Menu>
  );
}
