import { CheckCircle2, Plus, Trash2, X } from "lucide-react";
import ButtonSelect from "../ButtonSelect";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { TextArea } from "../atoms/TextArea";
import { ASSERTION_VALUE_TYPES } from "@shared/analysis/assertion_expected";
import { NodeChip } from "../atoms/flow/NodeChip";
import { Card } from "./Card";
import { EmptyState } from "./EmptyState";
import { Notice } from "./Notice";
import { FormField } from "./FormField";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type {
  AssertionItem,
  AssertionRulesEditorProps,
  SelectOption,
} from "../../types";
import { Segmented } from "./Segmented";
import { patchAt } from "../../utils/listEdits";

const QUICK_ADD_OPTIONS: SelectOption[] = [
  { label: "Status is 200", value: "status-200" },
  { label: "Status is 2xx", value: "status-2xx" },
  { label: "Response time < 1000ms", value: "response-time-1000" },
  { label: "Body contains field", value: "body-contains-field" },
  { label: "Body field equals", value: "body-field-equals" },
  { label: "Body matches JSON Schema", value: "body-matches-schema" },
];

const QUICK_ADD_RULES: Record<string, AssertionItem[]> = {
  "status-200": [
    { source: "status", path: "", operator: "equals", expectedValue: "200" },
  ],
  "status-2xx": [
    { source: "status", path: "", operator: "gte", expectedValue: "200" },
    { source: "status", path: "", operator: "lt", expectedValue: "300" },
  ],
  "response-time-1000": [
    {
      source: "prev",
      path: "response.duration",
      operator: "lt",
      expectedValue: "1000",
    },
  ],
  "body-contains-field": [
    {
      source: "prev",
      path: "response.body.<fieldName>",
      operator: "exists",
      expectedValue: "",
    },
  ],
  "body-field-equals": [
    {
      source: "prev",
      path: "response.body.<fieldName>",
      operator: "equals",
      expectedValue: "",
    },
  ],
  "body-matches-schema": [
    {
      source: "prev",
      path: "response.body",
      operator: "matchesSchema",
      expectedValue: '{\n  "type": "object",\n  "required": []\n}',
    },
  ],
};

const OPERATORS: AssertionItem["operator"][] = [
  "equals",
  "notEquals",
  "contains",
  "notContains",
  "gt",
  "gte",
  "lt",
  "lte",
  "count",
  "exists",
  "notExists",
  "matches",
  "notMatches",
  "type",
  "matchesSchema",
  "matchesSnapshot",
];
/** Operators whose rule compares against a value the author types; a snapshot compares against its baseline. */
const VALUELESS_OPERATORS: AssertionItem["operator"][] = [
  "exists",
  "notExists",
  "matchesSnapshot",
];
const TYPE_OPTIONS: SelectOption[] = ASSERTION_VALUE_TYPES.map((type) => ({
  label: type,
  value: type,
}));

/** The hint under Expected value: what each operator wants there. */
function getExpectedHint(operator: AssertionItem["operator"]): string {
  if (operator === "matches" || operator === "notMatches")
    return "A regular expression: ^ord_\\d+$, or /pattern/flags such as /^ok$/i. Values over 100,000 characters fail the rule.";
  if (operator === "matchesSchema")
    return "A JSON Schema (draft 2020-12, or the draft its $schema names). Point the path at response.body to check the whole body.";
  if (operator === "matchesSnapshot")
    return "The first run records this value as the baseline; later runs must match it. Ignore paths mask values that change every run.";
  return "Strings, numbers, booleans, and template variables are accepted.";
}

/** The rule editor works in strings; a schema written by an agent or an import may be an object. */
function expectedText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function CheckCircleCardIcon({ className }: { className?: string }) {
  return <CheckCircle2 className={className} />;
}

function FailedCardBadge() {
  return (
    <NodeChip tone="error" icon={<X className="h-3 w-3" />} className="shrink-0">
      Failed
    </NodeChip>
  );
}

function createEmptyRule(): AssertionItem {
  return {
    source: "prev",
    path: "response.body.",
    operator: "equals",
    expectedValue: "",
  };
}

function getRuleSummary(rule: AssertionItem): string {
  const target =
    rule.source === "status"
      ? "status"
      : `${rule.source}${rule.path ? `.${rule.path}` : ""}`;
  const expected =
    rule.operator === "matchesSchema" || rule.operator === "matchesSnapshot"
      ? ""
      : rule.expectedValue
        ? ` ${rule.expectedValue}`
        : "";
  return `${target} ${rule.operator}${expected}`;
}

function getPathHint(source: string): string {
  if (source === "prev")
    return "Use response.body.id, response.headers.content-type, or response.statusCode.";
  if (source === "variables")
    return "Use a variable name without {{variables. }} wrappers.";
  if (source === "cookies") return "Use the cookie name to assert.";
  if (source === "headers") return "Use the response header name to assert.";
  return "Status code assertions do not need a path.";
}

function RuleFailure({
  failure,
  evaluation,
  onShowInAnswer,
  getNodeLabel,
}: {
  failure: string;
  evaluation: AssertionEvaluation;
  onShowInAnswer?: ((nodeId: string) => void) | undefined;
  getNodeLabel?: ((nodeId: string) => string | undefined) | undefined;
}) {
  const checkedName =
    evaluation.sourceNodeId != null
      ? getNodeLabel?.(evaluation.sourceNodeId)
      : undefined;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-status-error">{failure}</span>
      {evaluation.sourceNodeId != null && onShowInAnswer && (
        <Button
          variant="ghost"
          size="xs"
          className="underline underline-offset-2"
          title={
            checkedName
              ? `Open the answer of ${checkedName}`
              : "Show in answer"
          }
          onClick={() => onShowInAnswer(evaluation.sourceNodeId!)}
        >
          Show in answer
        </Button>
      )}
    </span>
  );
}

function RuleValueField({
  rule,
  onPatch,
}: {
  rule: AssertionItem;
  onPatch: (patch: Partial<AssertionItem>) => void;
}) {
  return (
    <>
      {rule.operator === "type" && (
        <FormField label="Expected type">
          <ButtonSelect
            label="Expected type"
            options={TYPE_OPTIONS}
            value={rule.expectedValue}
            placeholder="Choose a type"
            onChange={(value) => onPatch({ expectedValue: value })}
          />
        </FormField>
      )}

      {rule.operator === "matchesSnapshot" && (
        <FormField
          label="Ignore paths"
          hint="JSONPath expressions whose values are ignored, separated by commas. e.g. $..updatedAt, $..requestId"
        >
          <Input
            aria-label="Ignore paths"
            value={(rule.ignorePaths ?? []).join(", ")}
            onChange={(event) =>
              onPatch({
                ignorePaths: event.target.value
                  .split(",")
                  .map((path) => path.trim())
                  .filter((path) => path !== ""),
              })
            }
            placeholder="$..updatedAt, $..requestId"
            className="font-mono"
          />
        </FormField>
      )}

      {rule.operator === "matchesSchema" && (
        <FormField label="JSON Schema" hint={getExpectedHint(rule.operator)}>
          <TextArea
            aria-label="JSON Schema"
            value={expectedText(rule.expectedValue)}
            onChange={(event) => onPatch({ expectedValue: event.target.value })}
            rows={10}
            spellCheck={false}
            className="font-mono"
          />
        </FormField>
      )}

      {!VALUELESS_OPERATORS.includes(rule.operator) &&
        rule.operator !== "type" &&
        rule.operator !== "matchesSchema" && (
          <FormField
            label="Expected value"
            hint={getExpectedHint(rule.operator)}
          >
            <Input
              value={rule.expectedValue}
              onChange={(event) =>
                onPatch({ expectedValue: event.target.value })
              }
              placeholder={
                rule.operator.endsWith("atches") ? "^ord_\\d+$" : "200"
              }
              className="font-mono"
            />
          </FormField>
        )}
    </>
  );
}

function AssertionRuleCard({
  rule,
  isLast,
  sourceOptions,
  evaluation,
  failureSentenceFor,
  onShowInAnswer,
  getNodeLabel,
  onPatch,
  onRemove,
}: {
  rule: AssertionItem;
  isLast: boolean;
  sourceOptions: SelectOption[];
  evaluation: AssertionEvaluation | undefined;
  failureSentenceFor?: ((evaluation: AssertionEvaluation) => string | undefined) | undefined;
  onShowInAnswer?: ((nodeId: string) => void) | undefined;
  getNodeLabel?: ((nodeId: string) => string | undefined) | undefined;
  onPatch: (patch: Partial<AssertionItem>) => void;
  onRemove: () => void;
}) {
  const failed = evaluation?.outcome === "fail";
  const failure =
    failed && evaluation !== undefined
      ? failureSentenceFor?.(evaluation)
      : undefined;
  return (
    <Card
      // By position: a key built from the rule's fields changed on every keystroke and remounted the card mid-edit.
      title={getRuleSummary(rule)}
      description={
        failure === undefined || evaluation === undefined ? undefined : (
          <RuleFailure
            failure={failure}
            evaluation={evaluation}
            onShowInAnswer={onShowInAnswer}
            getNodeLabel={getNodeLabel}
          />
        )
      }
      icon={failed ? FailedCardBadge : CheckCircleCardIcon}
      headingLevel={3}
      collapsible
      defaultExpanded={isLast}
      headerActions={
        <Button
          variant="ghost"
          intent="error"
          size="xs"
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Remove
        </Button>
      }
    >
      {evaluation !== undefined && (
        <details className="mb-4 text-xs text-text-secondary">
          <summary className="cursor-pointer select-none">Details</summary>
          <pre className="mt-1 overflow-auto rounded-node-ctl bg-well p-2 font-mono text-2xs">
            {JSON.stringify(evaluation, null, 2)}
          </pre>
        </details>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <FormField
          label="Source"
          hint="Choose the part of the response or workflow state to inspect."
        >
          <ButtonSelect
            label="Source"
            options={sourceOptions}
            value={rule.source}
            onChange={(value) =>
              onPatch({
                source: value as AssertionItem["source"],
                path: value === "status" ? "" : rule.path,
              })
            }
          />
        </FormField>

        <FormField label="Path" hint={getPathHint(rule.source)}>
          <Input
            value={rule.path}
            onChange={(event) => onPatch({ path: event.target.value })}
            placeholder={
              rule.source === "status" ? "Not required" : "response.body.id"
            }
            disabled={rule.source === "status"}
            className="font-mono"
          />
        </FormField>
      </div>

      <FormField
        label="Operator"
        hint="Use numeric operators for status codes and timings; exists/notExists ignore expected value."
      >
        <Segmented
          ariaLabel="Operator"
          size="sm"
          mono
          options={OPERATORS.map((operator) => ({
            value: operator,
            label: operator,
          }))}
          value={rule.operator}
          onChange={(operator) =>
            onPatch({
              operator,
              expectedValue: VALUELESS_OPERATORS.includes(operator)
                ? ""
                : rule.expectedValue,
            })
          }
        />
      </FormField>

      <RuleValueField rule={rule} onPatch={onPatch} />
    </Card>
  );
}

/** The assertion rule list: one card per rule, plus Add and Quick add. Shared by the Assertion node and an HTTP request's Retry until. */
export function AssertionRulesEditor({
  rules,
  onChange,
  responseLabel = "Previous result",
  evaluations = [],
  failureSentenceFor,
  onShowInAnswer,
  getNodeLabel,
}: AssertionRulesEditorProps) {
  const sourceOptions: SelectOption[] = [
    { label: responseLabel, value: "prev" },
    { label: "Workflow variables", value: "variables" },
    { label: "Status code", value: "status" },
    { label: "Cookies", value: "cookies" },
    { label: "Headers", value: "headers" },
  ];

  const updateRule = (index: number, patch: Partial<AssertionItem>) =>
    onChange(patchAt(rules, index, patch));

  return (
    <div className="space-y-4">
      <Notice tone="info" title="Assertion rules">
        Configured rules: <span className="font-semibold">{rules.length}</span>
      </Notice>

      <div className="space-y-3">
        {rules.map((rule, index) => (
          <AssertionRuleCard
            // By position: a key built from the rule's fields changed on every keystroke and remounted the card mid-edit.
            key={index}
            rule={rule}
            isLast={index === rules.length - 1}
            sourceOptions={sourceOptions}
            evaluation={evaluations.find(
              (candidate) => candidate.ruleIndex === index,
            )}
            failureSentenceFor={failureSentenceFor}
            onShowInAnswer={onShowInAnswer}
            getNodeLabel={getNodeLabel}
            onPatch={(patch) => updateRule(index, patch)}
            onRemove={() =>
              onChange(
                rules.filter((_, currentIndex) => currentIndex !== index),
              )
            }
          />
        ))}
      </div>

      {rules.length === 0 && (
        <EmptyState
          title="No assertion rules yet"
          description="Add one or pick a quick template."
          className="py-6"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onChange([...rules, createEmptyRule()])}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add assertion
        </Button>
        <ButtonSelect
          options={QUICK_ADD_OPTIONS}
          value=""
          placeholder="Quick add"
          onChange={(template) =>
            onChange([...rules, ...(QUICK_ADD_RULES[template] ?? [])])
          }
          buttonClass="min-w-48"
        />
      </div>
    </div>
  );
}
