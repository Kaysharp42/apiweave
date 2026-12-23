import { Fragment } from "react";
import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  MenuSeparator,
} from "@headlessui/react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import type { ActionMenuProps } from "../../types";

const ITEM_CLASS = [
  "flex h-8 w-full items-center gap-2 rounded-(--aw-radius-md) px-2.5 text-left text-body",
  "data-focus:bg-surface-hover",
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:-outline-offset-2",
  "data-disabled:cursor-not-allowed data-disabled:opacity-40",
].join(" ");

/**
 * A button that opens a list of actions (not a value — ButtonSelect owns
 * that). Headless UI owns the keyboard, the outside-click and the focus
 * return; this only supplies the trigger and the row look.
 */
export function ActionMenu({
  label,
  text,
  icon: Icon = MoreHorizontal,
  items,
  variant = "secondary",
}: ActionMenuProps) {
  return (
    <Menu>
      {text === undefined ? (
        <MenuButton as={IconButton} size="sm" tooltip={label}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        </MenuButton>
      ) : (
        <MenuButton as={Button} variant={variant} size="md" aria-label={label}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          {text}
        </MenuButton>
      )}

      <MenuItems
        anchor="bottom end"
        aria-label={label}
        className="z-50 min-w-[180px] overflow-hidden rounded-(--aw-radius-lg) bg-surface-float p-1 shadow-float focus:outline-hidden"
      >
        {items.map((item) => {
          const ItemIcon = item.icon;
          const destructive = item.intent === "error";
          return (
            <Fragment key={item.label}>
              {item.separatorBefore === true && (
                <MenuSeparator className="my-1 h-px bg-border" />
              )}
              <MenuItem
                as="button"
                type="button"
                disabled={item.disabled === true}
                onClick={item.onSelect}
                className={[
                  ITEM_CLASS,
                  destructive ? "text-status-error" : "text-text-primary",
                ].join(" ")}
              >
                {ItemIcon !== undefined && (
                  <ItemIcon
                    className={[
                      "h-4 w-4 shrink-0",
                      destructive
                        ? "text-status-error"
                        : "text-text-secondary",
                    ].join(" ")}
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 flex-1 truncate text-left">
                  {item.label}
                </span>
              </MenuItem>
            </Fragment>
          );
        })}
      </MenuItems>
    </Menu>
  );
}
