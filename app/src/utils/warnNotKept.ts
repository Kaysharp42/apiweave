import { toast } from "sonner";

/** Edits are never dropped without this being said. It stays until closed. */
export function warnNotKept(
  names: readonly string[],
  because: string,
): void {
  if (names.length === 0) return;
  const what =
    names.length === 1
      ? `Your last edit to ${names[0]} was`
      : `Your last edits to ${names.slice(0, -1).join(", ")} and ${names.at(-1)} were`;
  toast.warning(`${what} not kept, because ${because}.`, {
    duration: Infinity,
  });
}
