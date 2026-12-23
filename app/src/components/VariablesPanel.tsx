import { useReducer, useState } from "react";
import { Link, useLocation } from "react-router";
import { useWorkflow } from "../contexts/WorkflowContext";
import {
  BookOpen,
  GitBranch,
  GitMerge,
  Package,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { Badge } from "./atoms/Badge";
import { Button } from "./atoms/Button";
import { IconButton } from "./atoms/IconButton";
import { Input } from "./atoms/Input";
import { TextArea } from "./atoms/TextArea";
import { EmptyState } from "./molecules/EmptyState";
import {
  PanelTipsButton,
  PanelTipsCode,
  PanelTipsSection,
  PanelTipsSheet,
} from "./molecules/PanelTips";
import { VariableProvenanceModal } from "./molecules/VariableProvenanceModal";
import { usePanelTips } from "../hooks/usePanelTips";
import { tutorialLessonHref } from "../constants/tutorials/curriculum";
import { resolveTutorialScope } from "../utils/tutorialScope";
import useVariableProvenanceStore from "../stores/VariableProvenanceStore";

/** The header's add/cancel toggle for the new-variable form. */
function AddVariableToggle({
  showForm,
  onToggle,
}: {
  showForm: boolean;
  onToggle: () => void;
}) {
  return (
    <Button onClick={onToggle} size="xs" fullWidth variant={showForm ? "ghost" : "primary"}>
      {showForm ? "Cancel" : "+ Add variable"}
    </Button>
  );
}

export default function VariablesPanel() {
  const {
    variables: storedVariables,
    availableVariables: variables,
    updateVariable,
    deleteVariablesWithCleanup,
  } = useWorkflow();
  const provenanceMap = useVariableProvenanceStore((s) => s.provenance);
  const [tracingVar, setTracingVar] = useState<string | null>(null);
  const tips = usePanelTips("variables");
  const location = useLocation();
  const { orgSlug, workspaceSlug } = resolveTutorialScope(location.pathname);
  const tutorialHref = tutorialLessonHref(
    orgSlug,
    workspaceSlug,
    "variables-extractors",
  );

  type VariablesPanelState = {
    showForm: boolean;
    newVarName: string;
    newVarValue: string;
    editingVar: string | null;
    editValue: string;
    searchTerm: string;
  };

  type VariablesPanelAction =
    | { type: "toggle-form" }
    | { type: "set-new-var-name"; value: string }
    | { type: "set-new-var-value"; value: string }
    | { type: "start-edit"; varName: string; value: string }
    | { type: "set-edit-value"; value: string }
    | { type: "clear-edit" }
    | { type: "set-search-term"; value: string }
    | { type: "reset-add-form" };

  const initialState: VariablesPanelState = {
    showForm: false,
    newVarName: "",
    newVarValue: "",
    editingVar: null,
    editValue: "",
    searchTerm: "",
  };

  const [state, dispatch] = useReducer(
    (
      current: VariablesPanelState,
      action: VariablesPanelAction,
    ): VariablesPanelState => {
      switch (action.type) {
        case "toggle-form":
          return { ...current, showForm: !current.showForm };
        case "set-new-var-name":
          return { ...current, newVarName: action.value };
        case "set-new-var-value":
          return { ...current, newVarValue: action.value };
        case "start-edit":
          return {
            ...current,
            editingVar: action.varName,
            editValue: action.value,
          };
        case "set-edit-value":
          return { ...current, editValue: action.value };
        case "clear-edit":
          return { ...current, editingVar: null, editValue: "" };
        case "set-search-term":
          return { ...current, searchTerm: action.value };
        case "reset-add-form":
          return {
            ...current,
            showForm: false,
            newVarName: "",
            newVarValue: "",
          };
        default:
          return current;
      }
    },
    initialState,
  );

  const normalizedQuery = state.searchTerm.trim().toLowerCase();
  const filteredVariables = Object.entries(variables ?? {}).filter(
    ([varName, varValue]) => {
      if (!normalizedQuery) return true;

      const valueText =
        typeof varValue === "string" ? varValue : JSON.stringify(varValue);
      const usageHint = `{{variables.${varName}}}`;

      return (
        varName.toLowerCase().includes(normalizedQuery) ||
        valueText.toLowerCase().includes(normalizedQuery) ||
        usageHint.toLowerCase().includes(normalizedQuery)
      );
    },
  );

  const handleAdd = () => {
    if (state.newVarName.trim()) {
      updateVariable(state.newVarName.trim(), state.newVarValue);
      dispatch({ type: "reset-add-form" });
    }
  };

  const handleDelete = (varName: string) => {
    deleteVariablesWithCleanup([varName]);
  };

  const handleEdit = (varName: string, value: string) => {
    updateVariable(varName, value);
    dispatch({ type: "clear-edit" });
  };

  // A name only an extractor in this graph produces has no stored value to
  // edit: saving one would create a second, manual producer for it. Delete
  // stays, as it always was, so its uses can still be cleaned up.
  const extractorOnly = (varName: string): boolean =>
    Object.prototype.hasOwnProperty.call(variables, varName) &&
    !Object.prototype.hasOwnProperty.call(storedVariables, varName);

  return (
    <div className="relative w-full min-w-0 h-full flex flex-col overflow-hidden bg-surface-raised">
      {/* Header — stays put; the list below it is what scrolls */}
      <div className="shrink-0 space-y-2 border-b border-border bg-surface-overlay p-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative min-w-0 flex-1">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
            <Input
              type="text"
              value={state.searchTerm}
              onChange={(event) =>
                dispatch({ type: "set-search-term", value: event.target.value })
              }
              placeholder="Search variables"
              className="pl-8 py-1.5 text-xs"
              aria-label="Search variables"
            />
          </div>

          <PanelTipsButton
            isOpen={tips.isOpen}
            hasUnseen={tips.hasUnseen}
            onClick={tips.toggle}
            label="Variable syntax tips"
          />
        </div>

        <AddVariableToggle
          showForm={state.showForm}
          onToggle={() => dispatch({ type: "toggle-form" })}
        />
      </div>

      {/* Scrollable content */}
      <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-3 space-y-2">
        {state.showForm && (
          <div className="space-y-2 rounded-(--aw-radius-md) bg-well p-2 shadow-inset">
            <Input
              type="text"
              placeholder="Variable name"
              aria-label="Variable name"
              className="text-xs"
              value={state.newVarName}
              onChange={(e) =>
                dispatch({ type: "set-new-var-name", value: e.target.value })
              }
            />
            <TextArea
              placeholder="Value (can be JSON, text, etc.)"
              aria-label="Variable value"
              className="text-xs font-mono"
              rows={3}
              value={state.newVarValue}
              onChange={(e) =>
                dispatch({ type: "set-new-var-value", value: e.target.value })
              }
            />
            {/* A grid, not a flex row: buttons do not shrink, so two
                full-width ones in a row push the second out of the panel. */}
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={handleAdd} size="xs" fullWidth>
                Save
              </Button>
              <Button
                onClick={() => dispatch({ type: "reset-add-form" })}
                variant="ghost"
                size="xs"
                fullWidth
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {variables && Object.keys(variables).length > 0 ? (
          <div className="space-y-2">
            {filteredVariables.map(([varName, varValue]) => (
              <div
                key={varName}
                className="min-w-0 space-y-1.5 rounded-(--aw-radius-md) bg-surface-overlay p-2"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1">
                    <Badge
                      variant="secondary"
                      size="sm"
                      className="max-w-full font-mono"
                      title={varName}
                    >
                      <span className="min-w-0 truncate">{varName}</span>
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <IconButton
                      onClick={() => setTracingVar(varName)}
                      variant="ghost"
                      size="xs"
                      tooltip="Trace variable provenance"
                      className="shrink-0"
                    >
                      <GitBranch className="w-3 h-3" />
                    </IconButton>
                    {!extractorOnly(varName) && (
                      <IconButton
                        onClick={() =>
                          dispatch({
                            type: "start-edit",
                            varName,
                            value:
                              typeof varValue === "string"
                                ? varValue
                                : JSON.stringify(varValue),
                          })
                        }
                        variant="ghost"
                        size="xs"
                        tooltip="Edit variable"
                        className="shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                      </IconButton>
                    )}
                    <IconButton
                      onClick={() => handleDelete(varName)}
                      variant="error"
                      size="xs"
                      tooltip="Delete variable"
                      className="shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </IconButton>
                  </div>
                </div>

                {state.editingVar === varName ? (
                  <div className="space-y-1">
                    <TextArea
                      aria-label={`Variable ${varName} value`}
                      className="text-xs font-mono"
                      rows={3}
                      value={state.editValue}
                      onChange={(e) =>
                        dispatch({
                          type: "set-edit-value",
                          value: e.target.value,
                        })
                      }
                    />
                    <div className="grid grid-cols-2 gap-1">
                      <Button
                        onClick={() => handleEdit(varName, state.editValue)}
                        size="xs"
                        fullWidth
                      >
                        Save
                      </Button>
                      <Button
                        onClick={() => dispatch({ type: "clear-edit" })}
                        variant="ghost"
                        size="xs"
                        fullWidth
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="min-w-0 max-h-24 overflow-y-auto overflow-x-hidden rounded-(--aw-radius-md) bg-well p-1.5 font-mono text-xs text-text-secondary shadow-inset">
                    {typeof varValue === "string" ? (
                      <pre className="whitespace-pre-wrap break-all">
                        {varValue}
                      </pre>
                    ) : (
                      <pre className="whitespace-pre-wrap break-all">
                        {JSON.stringify(varValue, null, 2)}
                      </pre>
                    )}
                  </div>
                )}

                <div className="min-w-0 text-2xs text-text-secondary">
                  <span className="break-all">
                    Use:{" "}
                    <code className="rounded-(--aw-radius-sm) bg-surface-hover px-1 break-all">{`{{variables.${varName}}}`}</code>
                  </span>
                </div>
              </div>
            ))}

            {filteredVariables.length === 0 && (
              <EmptyState
                title="No matching variables"
                description="Try a different search term"
                className="py-6"
              />
            )}
          </div>
        ) : (
          <EmptyState
            title="No workflow variables yet"
            description="Create variables to share data between nodes"
            className="py-6"
          />
        )}
      </div>

      {/* Tips — on demand, so the list keeps the full panel height */}
      <PanelTipsSheet
        isOpen={tips.isOpen}
        onClose={tips.close}
        title="Variables & branch syntax"
      >
        <PanelTipsSection title="Workflow variables" icon={Package}>
          <ul className="min-w-0 list-disc list-outside space-y-1.5 pl-4 marker:text-text-muted">
            <li className="wrap-break-word">
              Extract values from API responses using{" "}
              <span className="font-medium text-text-primary">
                Store response as variables
              </span>
              .
            </li>
            <li className="wrap-break-word">
              Reference a variable in any field:{" "}
              <PanelTipsCode>{`{{variables.name}}`}</PanelTipsCode>
            </li>
            <li className="wrap-break-word">
              Values persist for the whole workflow run.
            </li>
          </ul>
        </PanelTipsSection>

        <PanelTipsSection title="Parallel branches" icon={GitMerge}>
          <ul className="min-w-0 list-disc list-outside space-y-1.5 pl-4 marker:text-text-muted">
            <li className="wrap-break-word">
              Access a specific branch:{" "}
              <PanelTipsCode>{`{{prev[0].response}}`}</PanelTipsCode>
            </li>
            <li className="wrap-break-word">
              Single predecessor:{" "}
              <PanelTipsCode>{`{{prev.response}}`}</PanelTipsCode>
            </li>
          </ul>
        </PanelTipsSection>

        <PanelTipsSection title="Learn more" icon={BookOpen}>
          <p className="wrap-break-word">
            <Link
              to={tutorialHref}
              className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
            >
              Read the tutorial
            </Link>
          </p>
        </PanelTipsSection>
      </PanelTipsSheet>

      <VariableProvenanceModal
        isOpen={tracingVar !== null}
        onClose={() => setTracingVar(null)}
        variableName={tracingVar ?? ""}
        provenance={tracingVar !== null ? (provenanceMap[tracingVar] ?? null) : null}
      />
    </div>
  );
}
