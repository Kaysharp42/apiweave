import { useContext } from "react";
import { AlertTriangle, Wrench } from "lucide-react";
import { Button } from "../atoms/Button";
import { Select } from "../atoms/Select";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { Notice } from "../molecules/Notice";
import { describeLocator } from "@shared/browser/describe_locator";
import { canRepickNeedsReviewReason } from "@shared/browser/needs_review_repick";
import { BrowserStepRepairContext } from "../../contexts/BrowserStepRepairContext";
import {
  defaultMatch,
  needsReviewReasonText,
  SUPPORTED_BROWSER_ACTIONS,
} from "../../utils/browserStep";
import { createCardIcon } from "./createCardIcon";
import type { BrowserStepDraft } from "../../types/BrowserStepDraft";

const AlertCardIcon = createCardIcon(AlertTriangle);
const WrenchCardIcon = createCardIcon(Wrench);

/** A recorded step the recorder could not capture faithfully: why, and the repairs that resolve it. */
export function BrowserNeedsReviewView({
  draft,
  update,
}: {
  draft: BrowserStepDraft;
  update: (patch: Partial<BrowserStepDraft>) => void;
}) {
  const repair = useContext(BrowserStepRepairContext);
  const reason = draft.needsReviewReason ?? "unsupported-check";
  // Only a gap with an element to pick offers a re-pick, when the canvas can
  // replay up to this step. Without a canvas there is nothing to replay or
  // delete on, so those actions are hidden.
  const canRepick = repair !== null && canRepickNeedsReviewReason(reason) && repair.canRepick;
  const canRerecord = repair !== null && repair.canRerecord;

  return (
    <div className="space-y-4">
      <Card title="Needs review" icon={AlertCardIcon} headingLevel={3}>
        <div className="space-y-4">
          <div role="note">
            <Notice tone="warning" title="This step needs review">
              {needsReviewReasonText(reason)}
            </Notice>
          </div>
          {draft.needsReviewHasLocator ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-text-secondary">Element</p>
              <p className="break-all font-mono text-xs text-text-secondary">
                {`page.${describeLocator(draft.locator)}`}
              </p>
              {draft.description !== "" ? (
                <p className="text-xs text-text-secondary">{draft.description}</p>
              ) : null}
            </div>
          ) : null}
          <FormField
            label="Replace with step"
            hint="Choose what this step should do instead. The element is kept where the new step uses it, then save the step."
          >
            <Select
              value=""
              onChange={(event) => {
                const next = SUPPORTED_BROWSER_ACTIONS.find(
                  (option) => option.value === event.target.value,
                );
                if (!next) return;
                update({
                  action: next.value,
                  match: defaultMatch(next.value),
                  needsReviewReason: null,
                  needsReviewHasLocator: false,
                  ...(next.value === "press"
                    ? { pressOnElement: draft.needsReviewHasLocator }
                    : {}),
                });
              }}
            >
              <option value="">Choose a step…</option>
              {SUPPORTED_BROWSER_ACTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      </Card>
      {repair !== null ? (
        <Card title="Repairs" icon={WrenchCardIcon} headingLevel={3}>
          <div className="flex flex-wrap gap-2">
            {canRepick ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => repair.repick()}
              >
                Re-pick element
              </Button>
            ) : null}
            {canRerecord ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => repair.rerecord()}
              >
                Re-record from here
              </Button>
            ) : null}
            <Button
              variant="ghost"
              intent="error"
              size="sm"
              onClick={() => repair.deleteNode()}
            >
              Delete
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
