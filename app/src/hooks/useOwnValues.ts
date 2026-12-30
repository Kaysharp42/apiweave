import { useState } from "react";
import type { ImportReference } from "@shared/types/ImportReference";

interface Question {
  readonly input: unknown;
  readonly references: readonly ImportReference[];
  readonly keep: readonly string[];
}

/**
 * What the file in an import dialog asks of the person's own values, and which
 * of it they ticked. It holds for this `input` only: another file starts with
 * nothing ticked, and so does the same one after `reset`.
 */
export function useOwnValues(input: unknown) {
  const [question, setQuestion] = useState<Question | null>(null);
  const current = question?.input === input ? question : null;

  return {
    references: current?.references ?? [],
    /** The ticked names; `undefined` while nothing has been asked about this input. */
    keep: current?.keep,
    /** Call with the `references` of a parse of this input. */
    found: (references: readonly ImportReference[] | undefined): void =>
      setQuestion((previous) =>
        references?.length
          ? {
              input,
              references,
              keep:
                previous !== null && previous.input === input
                  ? previous.keep
                  : [],
            }
          : null,
      ),
    toggle: (reference: string): void =>
      setQuestion(
        (previous) =>
          previous && {
            ...previous,
            keep: previous.keep.includes(reference)
              ? previous.keep.filter((name) => name !== reference)
              : [...previous.keep, reference],
          },
      ),
    reset: (): void => setQuestion(null),
    /** What to import: the preview, or when something is ticked a second read that keeps it. */
    chosen: async <T>(
      preview: T,
      read: (keep: readonly string[]) => Promise<T>,
    ): Promise<T> => (current?.keep.length ? read(current.keep) : preview),
  };
}
