import { useState, type JSX } from "react";
import { CheckCircle2 } from "lucide-react";
import { AssertionRulesEditor } from "../molecules/AssertionRulesEditor";
import { Card } from "../molecules/Card";
import { SettingRow } from "../molecules/SettingRow";
import { SwitchRow } from "../molecules/SwitchRow";
import { Segmented } from "../molecules/Segmented";
import type {
  AssertionConfigPanelProps,
  AssertionItem,
  NodeModalAssertionFailureMode,
  NodeModalAssertionTabKey,
  NodePanelDraftProps,
} from "../../types";

function CheckCircleCardIcon({ className }: { className?: string }) {
  return <CheckCircle2 className={className} />;
}

export function AssertionConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab = "rules",
  onDraftChange,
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
    workingDataRef.current = {
      ...workingDataRef.current,
      config: {
        assertions: nextAssertions,
        continueOnFail: nextContinueOnFail,
        failureMode: nextFailureMode,
      },
    };
    onDraftChange?.();
  };

  const updateRules = (nextAssertions: AssertionItem[]) => {
    setAssertions(nextAssertions);
    writeConfig(nextAssertions);
  };

  const renderRules = () => (
    <AssertionRulesEditor rules={assertions} onChange={updateRules} />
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
          <SettingRow
            block
            title="Failure mode"
            description="Stop on first failure is faster; run all gives a fuller report for test suites."
            control={
              <Segmented<NodeModalAssertionFailureMode>
                ariaLabel="Failure mode"
                options={[
                  { value: "first", label: "Stop on first failure" },
                  { value: "all", label: "Run all, report failures" },
                ]}
                value={failureMode}
                onChange={(value) => {
                  setFailureMode(value);
                  writeConfig(assertions, continueOnFail, value);
                }}
              />
            }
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
