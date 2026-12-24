import { Button } from "../atoms/Button";
import { Tooltip } from "../atoms/Tooltip";
import { useMergeSides } from "../../contexts/MergeSidesContext";
import type { MergeViewFooterProps } from "../../types";

/** The merge view's actions: give up, move between what is left, or finish. */
export function MergeViewFooter(props: MergeViewFooterProps) {
  const { busy, resolved, total } = props;
  const update = useMergeSides() !== null;
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <Button
        variant="secondary"
        intent="error"
        size="sm"
        disabled={busy}
        onClick={props.onAbandon}
      >
        {update ? "Cancel update" : "Abandon merge"}
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        <Tooltip content="Previous unresolved conflict (Alt+↑)">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || resolved === total}
            onClick={props.onPrevious}
          >
            Previous conflict
          </Button>
        </Tooltip>
        <Tooltip content="Next unresolved conflict (Alt+↓)">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || resolved === total}
            onClick={props.onNext}
          >
            Next conflict
          </Button>
        </Tooltip>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !props.canFinish}
          loading={busy}
          onClick={props.onFinish}
        >
          {update ? "Finish update" : "Finish merge"}
        </Button>
      </div>
    </div>
  );
}
