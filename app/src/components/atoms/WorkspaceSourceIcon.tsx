import { HardDrive, UserRound } from "lucide-react";
import type { Workspace } from "../../types/Workspace";

/** One icon vocabulary for the switcher's button and rows, so they read as the same thing. */
export function WorkspaceSourceIcon({
  workspace,
  className,
}: {
  readonly workspace: Workspace | null;
  readonly className: string;
}) {
  const Icon = workspace === null || workspace.isPersonal ? UserRound : HardDrive;
  return <Icon className={`${className} shrink-0`} aria-hidden="true" />;
}
