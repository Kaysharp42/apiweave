import { Button } from "../../atoms/Button";
import { EmptyState } from "../../molecules/EmptyState";
import type { SidebarLoadFailedProps } from "../../../types";

/** A sidebar list that is empty because reading it failed, not because there is nothing. */
export function SidebarLoadFailed({
  icon: Icon,
  items,
  onRetry,
}: SidebarLoadFailedProps) {
  return (
    <EmptyState
      icon={<Icon className="w-12 h-12 text-text-muted" strokeWidth={1.5} />}
      title={`${items} could not be loaded`}
      description="Reading them failed."
      action={
        <Button variant="primary" intent="default" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}
