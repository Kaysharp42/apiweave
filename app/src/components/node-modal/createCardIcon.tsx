import type { LucideIcon } from "lucide-react";

/** A Card `icon` component for a lucide icon, so the Card sizes it with its own className. */
export function createCardIcon(Icon: LucideIcon) {
  return function CardIcon({ className }: { className?: string | undefined }) {
    return <Icon className={className} />;
  };
}
