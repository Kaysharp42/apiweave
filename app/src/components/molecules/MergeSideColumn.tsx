import { Check } from "lucide-react";
import { GitMergeValue } from "./GitMergeValue";
import { Button } from "../atoms/Button";
import type { MergeChoiceProps, MergeSideColumnProps } from "../../types";

/** What the arrow and the labelled button share: pressed state, name and handler. */
function choiceButtonProps({
  side,
  label,
  chosen,
  disabled,
  onChoose,
}: MergeChoiceProps) {
  return {
    variant: chosen ? ("secondary" as const) : ("ghost" as const),
    size: "xs" as const,
    disabled,
    "aria-pressed": chosen,
    "aria-label": `Take ${side === "ours" ? "your" : "the remote"} copy of ${label}`,
    onClick: onChoose,
  };
}

/**
 * One side's choice for one field, as an arrow between the columns or a
 * labelled button under the copy. Both carry the same accessible name, so a
 * test or a reader finds the same control at either width. The chosen side is
 * a raised key (with a check when labelled) and the other is flat, as in a
 * segmented control: shape, not a status hue, carries the decision.
 */
export function MergeChoice(props: MergeChoiceProps) {
  const { side, chosen } = props;
  return (
    <Button
      {...choiceButtonProps(props)}
      icon={chosen ? <Check className="h-3 w-3" aria-hidden="true" /> : undefined}
    >
      {side === "ours" ? "Use yours" : "Use remote"}
    </Button>
  );
}

/** One copy's column: its heading, its value, and — when the columns are stacked — its labelled choice. */
export function MergeSideColumn({
  side,
  label,
  value,
  chosen,
  wide,
  disabled,
  onChoose,
}: MergeSideColumnProps) {
  return (
    <section className="min-w-0">
      <p className="text-2xs font-semibold text-text-secondary">
        {side === "ours" ? "Yours" : "Remote"}
      </p>
      <div className="mt-1">
        <GitMergeValue value={value} />
      </div>
      {!wide && (
        <div className="mt-2">
          <MergeChoice
            side={side}
            label={label}
            chosen={chosen}
            disabled={disabled}
            onChoose={onChoose}
          />
        </div>
      )}
    </section>
  );
}

/** The arrow a side takes into the result when the columns sit side by side. */
export function MergeArrow(props: MergeChoiceProps) {
  const { side } = props;
  return (
    <Button
      {...choiceButtonProps(props)}
    >
      <span aria-hidden="true">{side === "ours" ? "»" : "«"}</span>
    </Button>
  );
}
