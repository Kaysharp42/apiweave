import type { RunIteration } from "@shared/types/RunIteration";

/** A run's place in its group: "Iteration 3/10" for a data-driven run; a load run's iterations are parallel, so it only says "Load run". */
export function formatRunIteration(iteration: RunIteration): string {
  return iteration.load ? "Load run" : `Iteration ${iteration.index}/${iteration.count}`;
}
