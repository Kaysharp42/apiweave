import { useRef } from "react";
import { Button } from "../atoms/Button";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import useLeaveBranchStore from "../../stores/LeaveBranchStore";
import { agentName } from "../../utils/agentName";
import { lastWorkText } from "../../utils/agentAtWorkText";

/** Asked before the user pulls a branch away from a working agent. */
export function LeaveBranchDialog() {
  const question = useLeaveBranchStore((state) => state.question);
  const open = useLeaveBranchStore((state) => state.open);
  const answer = useLeaveBranchStore((state) => state.answer);
  const stayRef = useRef<HTMLButtonElement>(null);
  if (question === null) return null;
  const { work, branch, target, merging, deleting } = question;
  const lead = merging
    ? `Merging opens ${target}, so`
    : `If you switch to ${target},`;
  const stay = (): void => answer(false);
  const way = deleting ? "" : ` It may then switch back to ${branch}.`;

  return (
    <Modal
      isOpen={open}
      onClose={stay}
      initialFocus={stayRef}
      title={`${agentName(work.agent)} is working on this branch`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => answer(true)}>
            {merging ? "Merge anyway" : `Switch to ${target}`}
          </Button>
          <Button ref={stayRef} size="sm" onClick={stay}>
            Stay on this branch
          </Button>
        </>
      }
    >
      <div className="space-y-3 p-5 text-body break-words text-text-secondary">
        <p>
          {lastWorkText(work)}
          {/* Without a workflow it already says "here". */}
          {work.workflowName !== null && (
            <>
              {" "}
              on{" "}
              <span className="font-mono text-(--aw-branch-edge)">{branch}</span>
            </>
          )}
          .
        </p>
        <Notice tone="info">
          {lead} its next change is refused instead of landing there.{way}
        </Notice>
      </div>
    </Modal>
  );
}
