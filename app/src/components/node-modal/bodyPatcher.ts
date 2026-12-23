/** An editor's `update(patch)`: `current` with `patch` laid over it, handed to `onChange`. */
export function bodyPatcher<T extends object>(
  current: T,
  onChange: (next: T) => void,
) {
  return (patch: Partial<T>) => onChange({ ...current, ...patch });
}
