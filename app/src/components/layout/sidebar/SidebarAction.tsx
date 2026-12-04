import { IconButton } from "../../atoms/IconButton";
import type { SidebarActionProps } from "../../../types";

/**
 * Reusable action button for sidebar items (export, delete, etc.).
 * The owning row hides the whole action overlay until hover, keyboard focus
 * (`:focus-visible`) or an open row menu.
 */
export function SidebarAction({
  icon: Icon,
  label,
  onClick,
  destructive = false,
  className = "",
}: SidebarActionProps) {
  return (
    <IconButton
      size="sm"
      variant={destructive ? "error" : "ghost"}
      tooltip={label}
      onClick={onClick}
      className={className}
    >
      <Icon className="w-3.5 h-3.5" />
    </IconButton>
  );
}
