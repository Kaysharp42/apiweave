import { useState, type JSX } from "react";
import {
  ArrowRight,
  Clock,
  Filter,
  Info,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "../atoms/Button";
import ButtonSelect from "../ButtonSelect";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import { TemplateInput } from "../molecules/TemplateAutocomplete";
import { Tooltip } from "../atoms/Tooltip";
import { Card } from "../molecules/Card";
import { EmptyState } from "../molecules/EmptyState";
import { FormField } from "../molecules/FormField";
import { Notice } from "../molecules/Notice";
import { Segmented } from "../molecules/Segmented";
import { SettingRow } from "../molecules/SettingRow";
import { SwitchRow } from "../molecules/SwitchRow";
import { MERGE_STRATEGY_NAMES } from "../../constants/MergeStrategyNames";
import type {
  MergeConditionType,
  MergeConfigPanelProps,
  NodeModalConditionLogic,
  NodeModalMergeConfig,
  NodeModalMergeStrategy,
  NodeModalMergeTabKey,
  NodePanelDraftProps,
  SelectOption,
} from "../../types";

const CONDITION_OPERATORS: SelectOption[] = [
  "equals",
  "notEquals",
  "contains",
  "gt",
  "lt",
  "exists",
].map((operator) => ({ label: operator, value: operator }));

function createCardIcon(Icon: LucideIcon) {
  return function CardIcon({ className }: { className?: string }) {
    return <Icon className={className} />;
  };
}

const FilterCardIcon = createCardIcon(Filter);
const InfoCardIcon = createCardIcon(Info);

const STRATEGY_TIPS: Record<NodeModalMergeStrategy, string> = {
  all: "Tip: Use “Wait for all” when downstream nodes need every branch result.",
  any: "Tip: Use “Wait for any” for fastest-success fallback flows.",
  first:
    "Tip: “First completes” is useful when branch order is less important than response speed.",
  conditional:
    "Tip: Conditional merge evaluates branch fields before allowing the workflow to continue.",
};

const STRATEGY_OPTIONS: Array<{
  key: NodeModalMergeStrategy;
  title: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    key: "all",
    title: MERGE_STRATEGY_NAMES.all,
    description: "All branches must complete before continuing",
    icon: Clock,
  },
  {
    key: "any",
    title: MERGE_STRATEGY_NAMES.any,
    description: "Continue after first successful branch",
    icon: Sparkles,
  },
  {
    key: "first",
    title: MERGE_STRATEGY_NAMES.first,
    description: "Use the first branch result",
    icon: ArrowRight,
  },
  {
    key: "conditional",
    title: MERGE_STRATEGY_NAMES.conditional,
    description: "Continue only if conditions match",
    icon: Filter,
  },
];

function normalizeBranchIndex(value: string): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function createCondition(): MergeConditionType {
  return {
    branchIndex: 0,
    field: "response.statusCode",
    operator: "equals",
    value: "200",
  };
}

export function MergeConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab = "strategy",
  onDraftChange,
}: MergeConfigPanelProps & NodePanelDraftProps) {
  const [mergeStrategy, setMergeStrategy] = useState<NodeModalMergeStrategy>(
    initialConfig.mergeStrategy ?? "all",
  );
  const [conditions, setConditions] = useState<MergeConditionType[]>(
    initialConfig.conditions ?? [],
  );
  const [conditionLogic, setConditionLogic] = useState<NodeModalConditionLogic>(
    initialConfig.conditionLogic ?? "OR",
  );
  const [continueOnFail, setContinueOnFail] = useState(
    initialConfig.continueOnFail ?? false,
  );

  const writeConfig = (
    nextStrategy = mergeStrategy,
    nextConditions = conditions,
    nextConditionLogic = conditionLogic,
    nextContinueOnFail = continueOnFail,
  ) => {
    const nextConfig: NodeModalMergeConfig = {
      mergeStrategy: nextStrategy,
      conditions: nextConditions,
      conditionLogic: nextConditionLogic,
      continueOnFail: nextContinueOnFail,
    };
    workingDataRef.current = {
      ...workingDataRef.current,
      config: { ...nextConfig },
    };
    onDraftChange?.();
  };

  const updateStrategy = (nextStrategy: NodeModalMergeStrategy) => {
    setMergeStrategy(nextStrategy);
    writeConfig(nextStrategy);
  };

  const addCondition = () => {
    const nextConditions = [...conditions, createCondition()];
    setConditions(nextConditions);
    writeConfig(mergeStrategy, nextConditions);
  };

  const removeCondition = (index: number) => {
    const nextConditions = conditions.filter(
      (_, currentIndex) => currentIndex !== index,
    );
    setConditions(nextConditions);
    writeConfig(mergeStrategy, nextConditions);
  };

  const updateCondition = (
    index: number,
    patch: Partial<MergeConditionType>,
  ) => {
    const nextConditions = conditions.map((condition, currentIndex) =>
      currentIndex === index ? { ...condition, ...patch } : condition,
    );
    setConditions(nextConditions);
    writeConfig(mergeStrategy, nextConditions);
  };

  const renderStrategy = () => (
    <div className="space-y-4">
      <Card title="Merge strategy" icon={FilterCardIcon} flush headingLevel={3}>
        <SettingRow
          block
          title="Strategy"
          description={
            STRATEGY_OPTIONS.find((option) => option.key === mergeStrategy)
              ?.description ??
            "How the node decides when the branches have finished."
          }
          control={
            <Segmented<NodeModalMergeStrategy>
              ariaLabel="Strategy"
              options={STRATEGY_OPTIONS.map((option) => ({
                value: option.key,
                label: option.title,
                icon: <option.icon />,
              }))}
              value={mergeStrategy}
              onChange={updateStrategy}
            />
          }
        />
        <div className="px-4 pt-1 pb-3">
          <Notice tone="info">{STRATEGY_TIPS[mergeStrategy]}</Notice>
        </div>
      </Card>
    </div>
  );

  const renderConditionsDisabled = () => (
    <Card title="Conditions" icon={FilterCardIcon} flush headingLevel={3}>
      <Tooltip
        content="Conditions only apply to the “Conditional” strategy"
        placement="top"
      >
        <EmptyState
          icon={
            <Filter className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
          }
          title="Conditions are available for Conditional strategy"
          description="Switch the merge strategy to “Conditional” to add branch rules."
          className="py-6"
        />
      </Tooltip>
    </Card>
  );

  const renderConditions = () => {
    if (mergeStrategy !== "conditional") return renderConditionsDisabled();

    return (
      <div className="space-y-4">
        <Card
          title="Condition logic"
          icon={FilterCardIcon}
          flush
          headingLevel={3}
        >
          <SettingRow
            block
            title="Evaluate with"
            description="AND requires every condition to pass; OR allows any passing condition."
            control={
              <Segmented<NodeModalConditionLogic>
                ariaLabel="Evaluate with"
                options={[
                  { value: "AND", label: "AND" },
                  { value: "OR", label: "OR" },
                ]}
                value={conditionLogic}
                onChange={(logic) => {
                  setConditionLogic(logic);
                  writeConfig(mergeStrategy, conditions, logic);
                }}
              />
            }
          />
        </Card>

        <div className="space-y-3">
          {conditions.map((condition, index) => (
            <Card
              key={`${condition.branchIndex}-${condition.field}-${condition.operator}-${condition.value}-${index}`}
              title={`Condition ${index + 1}`}
              icon={FilterCardIcon}
              headingLevel={3}
              headerActions={
                <IconButton
                  tooltip="Remove condition"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeCondition(index)}
                >
                  <X className="h-4 w-4" />
                </IconButton>
              }
            >
              <div className="space-y-4">
                <div className="grid gap-4 xl:grid-cols-2">
                  <FormField
                    label="Branch index"
                    hint="Zero-based branch position from incoming edges."
                  >
                    <Input
                      type="number"
                      value={condition.branchIndex}
                      onChange={(event) =>
                        updateCondition(index, {
                          branchIndex: normalizeBranchIndex(event.target.value),
                        })
                      }
                      min="0"
                      className="font-mono"
                    />
                  </FormField>
                  <FormField
                    label="Field path"
                    hint="Use paths like response.statusCode or response.body.id."
                  >
                    <Input
                      value={condition.field}
                      onChange={(event) =>
                        updateCondition(index, { field: event.target.value })
                      }
                      placeholder="response.body.total"
                      className="font-mono"
                    />
                  </FormField>
                </div>

                <FormField
                  label="Operator"
                  hint="Exists only checks that the field is present and hides value input."
                >
                  <ButtonSelect
                    label="Operator"
                    options={CONDITION_OPERATORS}
                    value={condition.operator}
                    onChange={(operator) =>
                      updateCondition(index, {
                        operator,
                        value: operator === "exists" ? "" : condition.value,
                      })
                    }
                    buttonClass="font-mono"
                  />
                </FormField>

                {condition.operator !== "exists" && (
                  <FormField
                    label="Value"
                    hint="Supports literals and template variables."
                  >
                    <TemplateInput
                      value={condition.value}
                      onValueChange={(value) =>
                        updateCondition(index, { value })
                      }
                      placeholder="42"
                      className="font-mono"
                    />
                  </FormField>
                )}
              </div>
            </Card>
          ))}
        </div>

        {conditions.length === 0 && (
          <Card flush headingLevel={3}>
            <EmptyState
              title="No conditions yet"
              description="Add one to gate conditional merge behavior."
              className="py-6"
            />
          </Card>
        )}

        <Button variant="secondary" size="sm" onClick={addCondition}>
          <Filter className="h-4 w-4" aria-hidden="true" />
          Add condition
        </Button>
      </div>
    );
  };

  const renderSettings = () => (
    <Card title="Execution behavior" icon={InfoCardIcon} flush headingLevel={3}>
      <SwitchRow
        title="Continue on failure"
        description="When enabled, merge failures can be reported while downstream recovery nodes continue."
        checked={continueOnFail}
        onChange={(nextValue) => {
          setContinueOnFail(nextValue);
          writeConfig(mergeStrategy, conditions, conditionLogic, nextValue);
        }}
      />
    </Card>
  );

  const tabRenderers: Record<NodeModalMergeTabKey, () => JSX.Element> = {
    strategy: renderStrategy,
    conditions: renderConditions,
    settings: renderSettings,
  };

  return <div className="space-y-4">{tabRenderers[activeTab]()}</div>;
}
