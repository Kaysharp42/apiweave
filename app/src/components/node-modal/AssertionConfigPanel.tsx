import { useMemo, useState, type JSX } from "react";
import { CheckCircle2 } from "lucide-react";
import { failureSentence } from "@shared/analysis/assertion_values";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import { evaluationsForRules } from "../../utils/assertionEvaluations";
import { comparedConfigOf } from "../../utils/comparedConfig";
import { storedResultsFromOutput } from "../../utils/storedResultsFromOutput";
import { AssertionRulesEditor } from "../molecules/AssertionRulesEditor";
import { Card } from "../molecules/Card";
import { SwitchRow } from "../molecules/SwitchRow";
import { SegmentedSettingRow } from "./SegmentedSettingRow";
import { createCardIcon } from "./createCardIcon";
import { writeDraftConfig } from "./writeDraftConfig";
import type {
  AssertionConfigPanelProps,
  AssertionItem,
  NodeModalAssertionFailureMode,
  NodeModalAssertionTabKey,
  NodePanelDraftProps,
  SegmentedOption,
} from "../../types";

const FAILURE_MODE_OPTIONS: SegmentedOption<NodeModalAssertionFailureMode>[] = [
  { value: "first", label: "Stop on first failure" },
  { value: "all", label: "Run all, report failures" },
];

const CheckCircleCardIcon = createCardIcon(CheckCircle2);

export function AssertionConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab = "rules",
  onDraftChange,
  evaluations = [],
  result,
  getNodeOutput,
  onShowInAnswer,
  getNodeLabel,
}: AssertionConfigPanelProps & NodePanelDraftProps) {
  const [assertions, setAssertions] = useState<AssertionItem[]>(
    initialConfig.assertions ?? [],
  );
  const [continueOnFail, setContinueOnFail] = useState(
    initialConfig.continueOnFail ?? false,
  );
  const [failureMode, setFailureMode] = useState<NodeModalAssertionFailureMode>(
    initialConfig.failureMode ?? "first",
  );

  const writeConfig = (
    nextAssertions: AssertionItem[],
    nextContinueOnFail = continueOnFail,
    nextFailureMode = failureMode,
  ) => {
    writeDraftConfig(
      workingDataRef,
      {
        assertions: nextAssertions,
        continueOnFail: nextContinueOnFail,
        failureMode: nextFailureMode,
      },
      onDraftChange,
    );
  };

  const updateRules = (nextAssertions: AssertionItem[]) => {
    setAssertions(nextAssertions);
    writeConfig(nextAssertions);
  };

  const matchedEvaluations = useMemo(
    () => evaluationsForRules(evaluations, assertions),
    [evaluations, assertions],
  );
  const failureSentenceFor = (evaluation: AssertionEvaluation): string | undefined => {
    const results = storedResultsFromOutput(
      evaluation.sourceNodeId ?? "",
      evaluation.sourceNodeId === null
        ? undefined
        : getNodeOutput?.(evaluation.sourceNodeId),
    );
    return failureSentence(evaluation, comparedConfigOf(result), results);
  };

  const renderRules = () => (
    <AssertionRulesEditor
      rules={assertions}
      onChange={updateRules}
      evaluations={matchedEvaluations}
      failureSentenceFor={failureSentenceFor}
      onShowInAnswer={onShowInAnswer}
      getNodeLabel={getNodeLabel}
    />
  );

  const renderSettings = () => (
    <div className="space-y-4">
      <Card
        title="Failure behavior"
        icon={CheckCircleCardIcon}
        flush
        headingLevel={3}
      >
        <div className="divide-y divide-border">
          <SwitchRow
            title="Continue on failure"
            description="Record failed assertions but let the workflow continue to downstream nodes."
            checked={continueOnFail}
            onChange={(nextValue) => {
              setContinueOnFail(nextValue);
              writeConfig(assertions, nextValue, failureMode);
            }}
          />
          <SegmentedSettingRow<NodeModalAssertionFailureMode>
            title="Failure mode"
            description="Stop on first failure is faster; run all gives a fuller report for test suites."
            options={FAILURE_MODE_OPTIONS}
            value={failureMode}
            onChange={(value) => {
              setFailureMode(value);
              writeConfig(assertions, continueOnFail, value);
            }}
          />
        </div>
      </Card>
    </div>
  );

  const tabRenderers: Record<NodeModalAssertionTabKey, () => JSX.Element> = {
    rules: renderRules,
    settings: renderSettings,
  };

  return <div className="space-y-4">{tabRenderers[activeTab]()}</div>;
}
