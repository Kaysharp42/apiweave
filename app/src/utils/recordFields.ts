import type { ScopedEnvironment } from "../types";
import { sameValue } from "./assertUnchanged";

/** What the environment form edits. */
export const environmentFields = (env: ScopedEnvironment) => ({
  name: env.name,
  description: env.description?.trim() || null,
  swaggerDocUrl: env.swaggerDocUrl?.trim() || null,
  baseEnvironmentId: env.baseEnvironmentId ?? null,
  variables: env.variables,
});

/**
 * Whether the record a form was opened on reads differently now. One that is
 * gone, or cannot be read, counts as changed: nothing may be written over it.
 */
export function recordChanged<T>(
  opened: T,
  read: () => Promise<T | undefined>,
): Promise<boolean> {
  return read().then(
    (current) => !sameValue(opened, current),
    () => true,
  );
}
