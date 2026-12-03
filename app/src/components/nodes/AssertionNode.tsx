import { memo, useState, useMemo } from "react";
import { useNodeConfigPatch } from "../../hooks/useNodeConfigPatch";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeHandle } from "../atoms/flow/NodeHandle";
import { NodeChip } from "../atoms/flow/NodeChip";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import AssertionEditor from "../AssertionEditor";
import { Check, ListChecks, Pencil, Trash2, X } from "lucide-react";
import { NodeField } from "../atoms/flow/NodeField";
import { NodeSelectField } from "../atoms/flow/NodeSelectField";
import { nodeInputClass } from "../atoms/flow/nodeControlClasses";
import { useTemplateAutocomplete } from "../molecules/TemplateAutocomplete";
import { ASSERTION_SOURCES } from "../../constants/assertionSources";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import {
  assertionEvaluations,
  evaluationsForRules,
} from "../../utils/assertionEvaluations";
import type {
  AssertionNodeProps,
  AssertionItem,
} from "../../types/AssertionNodeProps";
import type { AssertionOperator } from "../../types";

type AssertionSource = AssertionItem["source"];

const ASSERTION_OPERATORS = [
  { value: "equals", label: "Equals (==)" },
  { value: "notEquals", label: "Not equals (!=)" },
  { value: "contains", label: "Contains" },
  { value: "notContains", label: "Does not contain" },
  { value: "gt", label: "Greater than (>)" },
  { value: "gte", label: "Greater than or equal (>=)" },
  { value: "lt", label: "Less than (<)" },
  { value: "lte", label: "Less than or equal (<=)" },
  { value: "count", label: "Count (array length)" },
  { value: "exists", label: "Exists" },
  { value: "notExists", label: "Does not exist" },
  { value: "matches", label: "Matches regex" },
  { value: "notMatches", label: "Does not match regex" },
  { value: "type", label: "Is of type" },
  { value: "matchesSchema", label: "Matches JSON schema" },
  { value: "matchesSnapshot", label: "Matches snapshot" },
] as const;

/** What to type for each operator's expected value. */
const EXPECTED_PLACEHOLDERS: Partial<Record<AssertionOperator, string>> = {
  count: "5",
  matches: "/^ord_\\d+$/i",
  notMatches: "error",
  type: "string, number, integer, boolean, object, array or null",
  matchesSchema: '{"type": "object", "required": ["id"]}',
};

/**
 * What the path field asks for, per source. Only `prev` takes a path; the
 * others take a single name, and the label is what tells the user so.
 */
const PATH_LABELS: Record<AssertionSource, string> = {
  prev: "Path",
  variables: "Variable name",
  cookies: "Cookie name",
  headers: "Header name",
  status: "Path",
};

const PATH_PLACEHOLDERS: Record<AssertionSource, string> = {
  prev: "body.status",
  variables: "tokenId",
  cookies: "Set-Cookie",
  headers: "Set-Cookie",
  status: "",
};

/** The row's path, written the way the user will read it in a template. */
function assertionPath(assertion: AssertionItem): string {
  switch (assertion.source) {
    case "prev":
      return `{{prev.${assertion.path}}}`;
    case "variables":
      return `{{variables.${assertion.path}}}`;
    case "cookies":
      return `Cookie: ${assertion.path}`;
    case "headers":
      return `Header: ${assertion.path}`;
    case "status":
      return "status";
  }
}

/**
 * Why one rule did not pass, in the runner's own words where it has them.
 *
 * The evaluation records the compared types, never the values themselves, so
 * a message built here can never echo a response body (or a token) onto the
 * canvas. A rule that failed a plain comparison has no `detail`; its
 * `actualState` still says whether the value was missing or wrong.
 */
function assertionFailureMessage(rule: AssertionEvaluation): string {
  if (rule.detail) return rule.detail;

  switch (rule.reasonCode) {
    case "source-unavailable":
      return "No upstream response to check";
    case "ambiguous-source":
      return "More than one upstream response to check";
    case "template-unresolved":
      return "Expected value still contains a template";
    case "comparison-error":
      return "The comparison could not run";
    case "skipped-after-failure":
      return "Not checked: an earlier rule failed";
    case "legacy-result":
      return "Recorded by an older run";
    default:
      return rule.actualState === "missing"
        ? "Value is missing"
        : "Value does not match";
  }
}

interface AssertionFormProps {
  onAdd: (assertion: AssertionItem) => void;
}

interface BranchHandleProps {
  id: "pass" | "fail";
  label: string;
  labelTone: "success" | "error";
  color: string;
  /** Pixels above (negative) or below the node's vertical centre. */
  offsetY: number;
}

/**
 * One of the assertion node's two outgoing sockets. Both are the same object
 * in two colours, so they are one component rather than two copies. The socket
 * name is `NodeHandle`'s label, revealed on socket hover or socket focus.
 */
const BranchHandle = ({
  id,
  label,
  labelTone,
  color,
  offsetY,
}: BranchHandleProps) => (
  <div
    className="absolute"
    style={{ top: "50%", right: 0, transform: `translateY(${offsetY}px)` }}
  >
    <NodeHandle
      type="source"
      position="right"
      id={id}
      color={color}
      label={label}
      labelTone={labelTone}
      style={{ position: "relative" }}
    />
  </div>
);

interface FormErrors {
  path: string;
  expectedValue: string;
}

const AssertionForm = ({ onAdd }: AssertionFormProps) => {
  const [source, setSource] = useState<AssertionSource>("prev");
  const [path, setPath] = useState("");
  const [operator, setOperator] = useState<AssertionOperator>("equals");
  const [expectedValue, setExpectedValue] = useState("");
  // The expected value goes through the same substitution the request does, so
  // `{{variables.orderId}}` is an ordinary thing to assert against.
  const expectedAutocomplete = useTemplateAutocomplete<HTMLInputElement>(
    expectedValue,
    setExpectedValue,
  );
  const [errors, setErrors] = useState<FormErrors>({
    path: "",
    expectedValue: "",
  });

  const handleAdd = () => {
    setErrors({ path: "", expectedValue: "" });

    if (source === "status") {
      onAdd({
        source,
        path: "",
        operator,
        expectedValue: expectedValue.trim(),
      });
      setErrors({ path: "", expectedValue: "" });
    } else if (["exists", "notExists"].includes(operator)) {
      if (path.trim()) {
        onAdd({
          source,
          path: path.trim(),
          operator,
          expectedValue: "",
        });
        setErrors({ path: "", expectedValue: "" });
      } else {
        setErrors({ path: "Path is required", expectedValue: "" });
        return;
      }
    } else if (operator === "count") {
      if (path.trim() && expectedValue.trim()) {
        onAdd({
          source,
          path: path.trim(),
          operator,
          expectedValue: expectedValue.trim(),
        });
        setErrors({ path: "", expectedValue: "" });
      } else {
        setErrors({
          path: path.trim() ? "" : "Path is required",
          expectedValue: expectedValue.trim() ? "" : "Count value required",
        });
        return;
      }
    } else {
      if (path.trim() && expectedValue.trim()) {
        onAdd({
          source,
          path: path.trim(),
          operator,
          expectedValue: expectedValue.trim(),
        });
        setErrors({ path: "", expectedValue: "" });
      } else {
        setErrors({
          path: path.trim() ? "" : "Path is required",
          expectedValue: expectedValue.trim() ? "" : "Expected value required",
        });
        return;
      }
    }

    setPath("");
    setExpectedValue("");
    setSource("prev");
    setOperator("equals");
  };

  return (
    <div className="space-y-1.5 rounded-node-ctl bg-well p-2 shadow-inset">
      <NodeSelectField
        id="assertion-source"
        label="Assert on"
        value={source}
        onChange={(next) => setSource(next as AssertionSource)}
        options={ASSERTION_SOURCES}
      />

      {source !== "status" && (
        <NodeField
          htmlFor="assertion-path"
          label={PATH_LABELS[source]}
          error={errors.path}
        >
          <input
            id="assertion-path"
            type="text"
            placeholder={PATH_PLACEHOLDERS[source]}
            value={path}
            onChange={(e) => setPath(e.target.value)}
            className={nodeInputClass({
              invalid: Boolean(errors.path),
              mono: true,
            })}
          />
        </NodeField>
      )}

      <NodeSelectField
        id="assertion-operator"
        label="Operator"
        value={operator}
        onChange={(next) => setOperator(next as AssertionOperator)}
        options={ASSERTION_OPERATORS}
      />

      {!["exists", "notExists"].includes(operator) && (
        <NodeField
          htmlFor="assertion-expected-value"
          label={operator === "count" ? "Expected count" : "Expected value"}
          error={errors.expectedValue}
        >
          <input
            id="assertion-expected-value"
            type="text"
            placeholder={EXPECTED_PLACEHOLDERS[operator] ?? "200"}
            className={nodeInputClass({
              invalid: Boolean(errors.expectedValue),
              mono: true,
            })}
            {...expectedAutocomplete.props}
          />
          {expectedAutocomplete.list}
        </NodeField>
      )}

      <Button
        type="button"
        variant="secondary"
        size="xs"
        fullWidth
        className="nodrag"
        onClick={handleAdd}
        aria-label="Add assertion"
      >
        Add assertion
      </Button>
    </div>
  );
};

const AssertionNode = ({ id, data, selected }: AssertionNodeProps) => {
  const updateNodeData = useNodeConfigPatch(id);
  const [editingIndex, setEditingIndex] = useState(-1);
  const [editDraft, setEditDraft] = useState<AssertionItem | null>(null);

  // A fixed identity icon, never a status swap. The status is already drawn by
  // the shell's border, glow and affordance; an icon that also changed with it
  // was the same fact rendered twice — and a green BadgeCheck sitting beside the
  // shell's success check read as two checks on one node.
  const icon = useMemo(() => <ListChecks className="w-4 h-4" />, []);

  // The outcome reports itself, so it is the one chip on this node allowed a
  // status tone. A failure names the count ("1 failed") rather than the ratio:
  // "1/2" is the same size for one failure out of two and out of a hundred.
  // Before a run there is no outcome to report: the evaluations arrive with the
  // finished run's node result, the same one the node modal reads.
  // Only while they still describe the configured rules: a rule added,
  // removed or reordered since the run would shift every verdict onto the
  // wrong row.
  const evaluations = useMemo(
    () =>
      evaluationsForRules(
        assertionEvaluations(data.executionResult),
        data.config?.assertions ?? [],
      ),
    [data.executionResult, data.config?.assertions],
  );
  const outcomes = useMemo(() => {
    const passed = new Set<number>();
    const failed = new Map<number, string>();
    const skipped = new Set<number>();
    for (const rule of evaluations) {
      if (rule.outcome === "pass") passed.add(rule.ruleIndex);
      else if (rule.outcome === "fail") {
        failed.set(rule.ruleIndex, assertionFailureMessage(rule));
      } else skipped.add(rule.ruleIndex);
    }
    return { passed, failed, skipped };
  }, [evaluations]);

  const typeChip = useMemo(() => {
    if (evaluations.length === 0) return null;

    const failed = outcomes.failed.size > 0;
    return (
      <NodeChip tone={failed ? "error" : "success"}>
        {failed
          ? `${outcomes.failed.size} failed`
          : `${outcomes.passed.size}/${evaluations.length}`}
      </NodeChip>
    );
  }, [evaluations, outcomes]);

  const extraHandles = useMemo(
    () => (
      <>
        {/* Pinned to their semantic colours — these two sockets mean pass and
            fail regardless of the node's own state. */}
        <BranchHandle
          id="pass"
          label="Pass"
          labelTone="success"
          color="var(--aw-status-success)"
          offsetY={-20}
        />
        <BranchHandle
          id="fail"
          label="Fail"
          labelTone="error"
          color="var(--aw-status-error)"
          offsetY={20}
        />
      </>
    ),
    [],
  );

  const handleAddAssertion = (assertion: AssertionItem) => {
    const assertions = data.config?.assertions ?? [];
    updateNodeData("assertions", [...assertions, assertion]);
  };

  const handleDeleteAssertion = (index: number) => {
    const assertions = data.config?.assertions ?? [];
    updateNodeData(
      "assertions",
      assertions.filter((_, i) => i !== index),
    );
    // Rows are addressed by index, so a row being edited below the deleted one
    // moves up with it; left alone, the open editor would sit on (and Save
    // would overwrite) the row that slid into its place.
    if (editingIndex > index) setEditingIndex(editingIndex - 1);
  };

  const assertionCount = data.config?.assertions?.length ?? 0;
  const status = data.executionStatus ?? "idle";

  /**
   * `2 passed`, or `1 failed: data.accessToken` — naming *what* broke is the
   * whole value of the summary. Falls back to the failure reason when the
   * failed rule no longer resolves to a configured path.
   */
  const resultSummary = useMemo(() => {
    if (evaluations.length === 0) return undefined;

    const failedCount = outcomes.failed.size;
    if (failedCount > 0) {
      const firstFailure = evaluations.find((rule) => rule.outcome === "fail");
      const failedPath =
        firstFailure !== undefined
          ? (data.config?.assertions?.[firstFailure.ruleIndex]?.path ??
            assertionFailureMessage(firstFailure))
          : undefined;

      return {
        operation: `${failedCount} failed`,
        figure: true,
        ...(failedPath && { argument: failedPath }),
      };
    }

    return { operation: `${outcomes.passed.size} passed`, figure: true };
  }, [evaluations, outcomes, data.config?.assertions]);

  return (
    <BaseNode
      title={data.label ?? NODE_KIND_NAMES.assertion}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      handleLeft={{ type: "target" }}
      collapsible={true}
      invalid={Boolean(data.invalid)}
      typeChip={typeChip}
      extraHandles={extraHandles}
      restLine={{
        operation: `${assertionCount} assertion${assertionCount !== 1 ? "s" : ""}`,
        figure: true,
      }}
      activityLine={{
        operation: "checking",
        argument: `${assertionCount} assertion${assertionCount !== 1 ? "s" : ""}`,
      }}
      {...(resultSummary && { resultSummary })}
      // N4: only cells with something to add. The runner does not time the
      // check, so there is no duration. A full pass already reads "2/2" on the
      // chip and "2 passed" on the result line; only a failure gains from the
      // ratio, because neither "1 failed" says out of how many.
      metrics={
        outcomes.failed.size > 0
          ? [
              {
                label: "passed",
                value: `${outcomes.passed.size}/${evaluations.length}`,
              },
            ]
          : []
      }
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-[250px]"
    >
      {({ isExpanded }) => (
        <div className={isExpanded ? "space-y-1.5 p-3" : ""}>
          {data.invalid && (
            <div
              className={
                isExpanded
                  ? "text-xs text-status-error"
                  : "px-3 pb-2 text-xs text-status-error"
              }
            >
              Fix the highlighted assertion
            </div>
          )}

          {isExpanded && (
            <div className="space-y-2">
              <AssertionForm onAdd={handleAddAssertion} />

              {data.config?.assertions && data.config.assertions.length > 0 ? (
                <div className="space-y-1.5">
                  {data.config.assertions.map((assertion, index) => {
                    const passed = outcomes.passed.has(index);
                    const failure = outcomes.failed.get(index);
                    const skipped = outcomes.skipped.has(index);
                    const path = assertionPath(assertion);

                    return (
                      <div
                        // The row has no id of its own, and two assertions can
                        // be identical in content. Deleting by index shifts the
                        // list, so index is the identity the edit/delete targets
                        // already use; keying by content collided instead.
                        key={index}
                        className="space-y-1 rounded-node-ctl bg-surface-hover p-1.5"
                      >
                        {editingIndex === index ? (
                          <AssertionEditor
                            value={editDraft}
                            onChange={(next) =>
                              setEditDraft(next as AssertionItem)
                            }
                            onCancel={() => {
                              setEditingIndex(-1);
                              setEditDraft(null);
                            }}
                            onSave={() => {
                              const updated = (
                                data.config?.assertions ?? []
                              ).map((a, i) =>
                                i === index ? { ...editDraft } : a,
                              );
                              updateNodeData("assertions", updated);
                              setEditingIndex(-1);
                              setEditDraft(null);
                            }}
                          />
                        ) : (
                          <div className="flex items-start justify-between gap-1">
                            <div className="min-w-0 flex-1">
                              {passed && (
                                <NodeChip
                                  tone="success"
                                  className="mb-1"
                                  icon={
                                    <Check className="h-3 w-3 text-status-success" />
                                  }
                                >
                                  Passed
                                </NodeChip>
                              )}
                              {failure !== undefined && (
                                <div className="mb-1 space-y-0.5">
                                  <NodeChip
                                    tone="error"
                                    icon={<X className="h-3 w-3" />}
                                  >
                                    Failed
                                  </NodeChip>
                                  <div className="text-xs text-status-error">
                                    {failure}
                                  </div>
                                </div>
                              )}
                              {skipped && (
                                <NodeChip tone="neutral" className="mb-1">
                                  Skipped
                                </NodeChip>
                              )}

                              <div
                                className="truncate font-mono text-xs text-text-primary"
                                title={path}
                              >
                                {path}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-text-secondary">
                                <span>{assertion.operator}</span>
                                {assertion.expectedValue && (
                                  <code className="rounded-node-chip bg-well px-1.5 py-0.5 font-mono text-2xs text-text-secondary shadow-inset">
                                    {assertion.expectedValue}
                                  </code>
                                )}
                              </div>
                            </div>

                            <div className="flex shrink-0 gap-1">
                              <IconButton
                                size="xs"
                                variant="ghost"
                                className="nodrag"
                                tooltip={`Edit assertion ${index + 1}`}
                                onClick={() => {
                                  setEditingIndex(index);
                                  setEditDraft({ ...assertion });
                                }}
                              >
                                <Pencil className="h-3 w-3" />
                              </IconButton>
                              <IconButton
                                size="xs"
                                variant="ghost"
                                className="nodrag hover:text-status-error!"
                                tooltip={`Delete assertion ${index + 1}`}
                                onClick={() => handleDeleteAssertion(index)}
                              >
                                <Trash2 className="h-3 w-3" />
                              </IconButton>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-2 text-xs text-(--aw-node-text-muted)">
                  No assertions yet. Add one above.
                </div>
              )}

              <div className="space-y-1 text-xs text-(--aw-node-text-muted)">
                <p>Connect Pass for all-pass, Fail for any failure.</p>
                <p>
                  Paths read <code className="font-mono">prev.*</code> or{" "}
                  <code className="font-mono">variables.*</code>, e.g.{" "}
                  <code className="font-mono">body.data[0].id</code>.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </BaseNode>
  );
};

export default memo(AssertionNode);
