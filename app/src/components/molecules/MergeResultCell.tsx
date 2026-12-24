import { GitMergeValue } from "./GitMergeValue";
import { MergeResultEditor } from "./MergeResultEditor";
import { MergeSideName } from "./MergeSideName";
import { fieldEditorKind } from "../../utils/mergeValues";
import { useMergeSides } from "../../contexts/MergeSidesContext";
import type { MergeResultCellProps } from "../../types";

/**
 * The Result column: what the merge would write now, and the way to edit it. A
 * whole-record or whole-file conflict, or one over an invalid record, is a
 * choice of copies only.
 */
export function MergeResultCell({
  conflict,
  label,
  current,
  resolution,
  sidesOnly,
  disabled,
  onValue,
  onClear,
  onInvalidChange,
}: MergeResultCellProps) {
  const kind = fieldEditorKind(conflict, current);
  const sides = useMergeSides();
  return (
    <section className="min-w-0">
      <p className="text-2xs font-semibold text-text-secondary">
        Result
      </p>
      <div className="mt-1">
        {sidesOnly ? (
          resolution === undefined && current === undefined ? (
            <p className="text-xs italic text-text-secondary">
              Unresolved.{" "}
              {sides === null ? (
                "The remote copy"
              ) : (
                <>
                  The <MergeSideName>{sides.theirs}</MergeSideName> copy
                </>
              )}{" "}
              stands in until you choose one.
            </p>
          ) : (
            <GitMergeValue value={current} />
          )
        ) : (
          <MergeResultEditor
            label={label}
            value={current}
            text={kind.text}
            long={kind.long}
            resolved={resolution !== undefined}
            disabled={disabled}
            onChange={onValue}
            onClear={onClear}
            onInvalidChange={onInvalidChange}
          />
        )}
      </div>
    </section>
  );
}
