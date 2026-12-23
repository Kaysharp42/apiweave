import type { MergeFieldHeaderProps } from "../../types";

/** The heading above one conflicted field, with what the merge cannot settle on its own said plainly. */
export function MergeFieldHeader({ heading, resolved, invalid }: MergeFieldHeaderProps) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-text-primary">
          {heading}
        </p>
        {!resolved && (
          <p className="text-2xs text-status-warning">
            Unresolved
          </p>
        )}
      </div>
      {invalid !== undefined && (
        <p
          role="note"
          className="mt-1 text-2xs text-status-warning"
        >
          {invalid}. Keeping one whole copy is the way out.
        </p>
      )}
    </>
  );
}
