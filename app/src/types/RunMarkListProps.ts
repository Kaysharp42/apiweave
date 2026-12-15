import type { RunOverviewMark } from "@shared/types/RunOverviewMark";

export interface RunMarkListProps {
  /** Oldest first, as a strip holds them; the list shows them newest first. */
  readonly marks: readonly RunOverviewMark[];
  /** An environment's name by id; null when the run had none or it was deleted. */
  readonly environmentName: (environmentId: string | null) => string | null;
  /** Opens a mark's run; a skip has no run and is not a button. */
  readonly onOpen: (mark: RunOverviewMark) => void;
  /** How many rows show before "Show all". */
  readonly initialCount?: number;
}
