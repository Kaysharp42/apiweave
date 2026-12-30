import { useState, useEffect } from "react";
import { useEnvironmentDraft } from "../../hooks/useEnvironmentDraft";
import { Check, Download, Lock, Pencil, Plus, Upload, X } from "lucide-react";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import { TextArea } from "../atoms/TextArea";
import ButtonSelect from "../ButtonSelect";
import { FormField } from "../molecules/FormField";
import { Card } from "../molecules/Card";
import SecretsPanel from "../SecretsPanel";
import { EnvironmentVariablesImportDialog } from "./EnvironmentVariablesImportDialog";
import { toDotenv } from "@shared/env-file/envFile";
import { downloadTextFile } from "../../utils/downloadFile";
import {
  getValidBaseEnvironmentOptions,
  resolveInheritedVariables,
} from "../../utils/environmentInheritance";
import type {
  EnvironmentFormProps,
  SelectOption,
} from "../../types";

export function EnvironmentForm({
  environment,
  workspaceId,
  onSubmit,
  onCancel,
  submitting = false,
  availableEnvironments = [],
  className = "",
}: EnvironmentFormProps) {
  const draft = useEnvironmentDraft(environment, workspaceId, onCancel);
  const {
    form,
    newVarKey,
    newVarValue,
    editingKey,
    editKey,
    editValue,
    nameError,
    setNewVarKey,
    setNewVarValue,
    setEditKey,
    setEditValue,
    setNameError,
    updateField,
    handleAddVariable,
    handleRemoveVariable,
    startEditVariable,
    cancelEditVariable,
    saveEditVariable,
    handleEditVariableKeyDown,
    completed,
  } = draft;
  const [showSecretsPanel, setShowSecretsPanel] = useState<boolean>(false);
  const [showImport, setShowImport] = useState<boolean>(false);

  useEffect(() => {
    setShowSecretsPanel(false);
    setShowImport(false);
  }, [environment]);

  const baseOptions = getValidBaseEnvironmentOptions(
    environment?.environmentId,
    availableEnvironments,
  );
  const inheritedGroups = resolveInheritedVariables(
    form.baseEnvironmentId,
    availableEnvironments,
  );
  const baseSelectOptions: SelectOption[] = [
    { value: "", label: "None" },
    ...baseOptions.map((opt) => ({
      value: opt.environmentId,
      label: opt.name,
    })),
  ];

  function validate(): boolean {
    if (!form.name.trim()) {
      setNameError("Name is required");
      return false;
    }
    setNameError(null);
    return true;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    const whole = completed();
    if (!whole) return;
    await onSubmit(whole);
  }

  const actions = (
    <>
      <Button variant="ghost" onClick={onCancel} disabled={submitting}>
        Cancel
      </Button>
      <Button variant="primary" loading={submitting} type="submit">
        {environment ? "Save changes" : "Create environment"}
      </Button>
    </>
  );

  return (
    <>
      <form onSubmit={handleSubmit} className={`space-y-4 ${className}`}>
        <Card
          title="Details"
          description={
            environment ? `Editing ${environment.name}` : "New environment"
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Name" required error={nameError ?? ""}>
              <Input
                value={form.name}
                onChange={(e) => updateField("name", e.target.value)}
                placeholder="e.g. Production"
                error={nameError ?? ""}
              />
            </FormField>

            <FormField
              label="Swagger doc URL"
              hint="Optional OpenAPI spec URL for this environment"
            >
              <Input
                value={form.swaggerDocUrl}
                onChange={(e) => updateField("swaggerDocUrl", e.target.value)}
                placeholder="https://api.example.com/openapi.json"
              />
            </FormField>
          </div>

          <div className="mt-4 space-y-4">
            <FormField
              label="Description"
              hint="Optional description of this environment"
            >
              <TextArea
                value={form.description}
                onChange={(e) => updateField("description", e.target.value)}
                placeholder="e.g. Production API endpoints"
                rows={2}
              />
            </FormField>

            <FormField
              label="Base environment"
              hint="Inherit variables from another environment; your own variables override matching names"
            >
              <ButtonSelect
                label="Base environment"
                value={form.baseEnvironmentId ?? ""}
                onChange={(value) =>
                  updateField("baseEnvironmentId", value || null)
                }
                options={baseSelectOptions}
              />
            </FormField>
          </div>

          {environment && (
            <div className="mt-4 border-t border-border pt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-body font-medium text-text-secondary">
                  Secrets
                </span>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => setShowSecretsPanel(true)}
                >
                  <Lock className="h-3 w-3" aria-hidden="true" /> Manage
                </Button>
              </div>
              <p className="text-xs text-text-secondary">
                Secrets are sensitive values (API keys, tokens) that users
                provide when running workflows.
              </p>
            </div>
          )}
        </Card>

        <Card title="Variables" footer={actions}>
          {inheritedGroups.length > 0 && (
            <div className="mb-4 space-y-2">
              <div className="text-body font-medium text-text-secondary">
                Inherited variables
              </div>
              {inheritedGroups.map(({ source, variables }) => (
                <div key={source.environmentId} className="space-y-1">
                  <p className="text-xs text-text-secondary">
                    from {source.name}
                  </p>
                  {Object.entries(variables).map(([key, value]) => (
                    <div
                      key={key}
                      className={`flex items-center gap-2 rounded-(--aw-radius-sm) bg-well px-2 py-1.5 shadow-inset ${
                        Object.prototype.hasOwnProperty.call(form.variables, key)
                          ? "opacity-40"
                          : ""
                      }`}
                    >
                      <span className="shrink-0 font-mono text-body text-text-secondary">
                        {key}
                      </span>
                      <span className="text-text-muted" aria-hidden="true">
                        =
                      </span>
                      <span className="flex-1 truncate font-mono text-body text-text-primary">
                        {value}
                      </span>
                      {Object.prototype.hasOwnProperty.call(
                        form.variables,
                        key,
                      ) && (
                        <span className="shrink-0 text-xs text-text-secondary">
                          overridden below
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-body font-medium text-text-secondary">
              Environment variables
            </span>
            <div className="flex gap-2">
              {environment && (
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<Upload className="h-3 w-3" aria-hidden="true" />}
                  onClick={() => setShowImport(true)}
                >
                  Import variables…
                </Button>
              )}
              <Button
                variant="secondary"
                size="xs"
                icon={<Download className="h-3 w-3" aria-hidden="true" />}
                disabled={Object.keys(form.variables).length === 0}
                onClick={() =>
                  downloadTextFile(
                    `${form.name.trim() || "environment"}.env`,
                    toDotenv(form.variables),
                    "text/plain",
                  )
                }
              >
                Export .env
              </Button>
            </div>
          </div>

          <div className="mb-1 grid grid-cols-[1fr_1fr_auto] gap-1">
            <span className="truncate px-2 py-1 font-mono text-2xs font-medium text-text-secondary">
              Name
            </span>
            <span className="truncate px-2 py-1 font-mono text-2xs font-medium text-text-secondary">
              Value
            </span>
            <span className="w-12" />
          </div>

          <div className="space-y-1">
            {Object.entries(form.variables).map(([key, value]) =>
              editingKey === key ? (
                <div
                  key={key}
                  className="grid grid-cols-[1fr_1fr_auto] items-center gap-1"
                >
                  <Input
                    autoFocus
                    value={editKey}
                    onChange={(e) => setEditKey(e.target.value)}
                    size="sm"
                    className="font-mono"
                    placeholder="Edit variable name"
                    aria-label="Edit variable name"
                    onKeyDown={handleEditVariableKeyDown}
                  />
                  <Input
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    size="sm"
                    className="font-mono"
                    placeholder="Edit value"
                    aria-label="Edit value"
                    onKeyDown={handleEditVariableKeyDown}
                  />
                  <span className="flex items-center gap-0.5">
                    <IconButton
                      onClick={saveEditVariable}
                      variant="success"
                      size="xs"
                      tooltip="Save"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      onClick={cancelEditVariable}
                      variant="ghost"
                      size="xs"
                      tooltip="Cancel"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </IconButton>
                  </span>
                </div>
              ) : (
                <div
                  key={key}
                  onDoubleClick={() => startEditVariable(key, value)}
                  className="group grid grid-cols-[1fr_1fr_auto] items-center gap-1 rounded-(--aw-radius-md) py-1 hover:bg-surface-hover"
                  title="Double-click to edit"
                >
                  <span className="truncate px-2 font-mono text-body text-text-secondary">
                    {key}
                  </span>
                  <span className="truncate px-2 font-mono text-body text-text-primary">
                    {value}
                  </span>
                  <span className="flex items-center gap-0.5">
                    <IconButton
                      onClick={() => startEditVariable(key, value)}
                      variant="ghost"
                      size="xs"
                      tooltip="Edit variable"
                      className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      onClick={() => handleRemoveVariable(key)}
                      variant="ghost"
                      size="xs"
                      tooltip="Remove variable"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </IconButton>
                  </span>
                </div>
              ),
            )}
          </div>

          <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-1">
            <Input
              type="text"
              value={newVarKey}
              onChange={(e) => setNewVarKey(e.target.value)}
              size="sm"
              className="font-mono"
              placeholder="Variable name"
              aria-label="Variable name"
            />
            <Input
              type="text"
              value={newVarValue}
              onChange={(e) => setNewVarValue(e.target.value)}
              size="sm"
              className="font-mono"
              placeholder="Value"
              aria-label="Value"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddVariable();
                }
              }}
            />
            <span className="w-12" aria-hidden="true" />
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 gap-1"
            onClick={handleAddVariable}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add variable
          </Button>

          <p className="mt-2 text-xs text-text-secondary">
            Use in workflows:{" "}
            <code className="rounded-(--aw-radius-sm) bg-well px-1 font-mono shadow-inset">
              {"{{env.variableName}}"}
            </code>
          </p>
        </Card>
      </form>

      {environment && (
        <EnvironmentVariablesImportDialog
          isOpen={showImport}
          environment={environment}
          variables={form.variables}
          onClose={() => setShowImport(false)}
          onImported={(variables) => updateField("variables", variables)}
        />
      )}

      <SecretsPanel
        key={environment?.environmentId ?? "no-environment"}
        isOpen={showSecretsPanel && !!environment}
        environment={environment ?? null}
        onClose={() => setShowSecretsPanel(false)}
      />
    </>
  );
}
