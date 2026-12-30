import { useEffect, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useUnappliedChanges } from "./useUnappliedChanges";
import { apiweave } from "../utils/apiweaveClient";
import { environmentFields, recordChanged } from "../utils/recordFields";
import type { EnvironmentFormData, EnvironmentFormProps } from "../types";

const EMPTY_FORM: EnvironmentFormData = {
  name: "",
  description: "",
  swaggerDocUrl: "",
  baseEnvironmentId: null,
  variables: {},
};

type VariableEdit = { variables: Record<string, string> } | { error: string };

function withTyped(
  variables: Record<string, string>,
  key: string,
  value: string,
): VariableEdit {
  const trimmedKey = key.trim();
  if (!trimmedKey && value === "") return { variables };
  if (!trimmedKey || value === "") {
    return { error: "Give the new variable a name and a value, or clear both" };
  }
  if (Object.prototype.hasOwnProperty.call(variables, trimmedKey)) {
    return { error: "Variable already exists" };
  }
  return { variables: { ...variables, [trimmedKey]: value } };
}

/**
 * What the environment form holds before it is saved: its fields and the
 * variable being added or edited. Changes count as the workspace's unsaved work.
 */
export function useEnvironmentDraft(
  environment: EnvironmentFormProps["environment"],
  workspaceId: EnvironmentFormProps["workspaceId"],
  onCancel: EnvironmentFormProps["onCancel"],
) {
  const [form, setForm] = useState<EnvironmentFormData>(EMPTY_FORM);
  const [newVarKey, setNewVarKey] = useState<string>("");
  const [newVarValue, setNewVarValue] = useState<string>("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editKey, setEditKey] = useState<string>("");
  const [editValue, setEditValue] = useState<string>("");
  const [nameError, setNameError] = useState<string | null>(null);

  // Whether the user has changed anything since the form was filled.
  const [changed, setChanged] = useState(false);
  useUnappliedChanges(
    workspaceId,
    () =>
      changed ||
      newVarKey !== "" ||
      newVarValue !== "" ||
      (editingKey !== null &&
        (editKey !== editingKey || editValue !== form.variables[editingKey])),
    {
      name: () => environment?.name ?? "a new environment",
      changed: async () =>
        environment && workspaceId
          ? recordChanged(environmentFields(environment), async () => {
              const { items } = await apiweave.environments.list(workspaceId);
              const current = items.find(
                (env) => env.environmentId === environment.environmentId,
              );
              return current && environmentFields(current);
            })
          : false,
      discard: onCancel,
    },
  );

  useEffect(() => {
    setChanged(false);
    if (environment) {
      setForm({
        name: environment.name,
        description: environment.description ?? "",
        swaggerDocUrl: environment.swaggerDocUrl ?? "",
        baseEnvironmentId: environment.baseEnvironmentId ?? null,
        variables: { ...environment.variables },
      });
    } else {
      setForm(EMPTY_FORM);
    }
    setNewVarKey("");
    setNewVarValue("");
  }, [environment]);

  function updateField<K extends keyof EnvironmentFormData>(
    key: K,
    value: EnvironmentFormData[K],
  ) {
    setChanged(true);
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === "name") setNameError(null);
  }

  function handleAddVariable() {
    const trimmedKey = newVarKey.trim();
    if (!trimmedKey || !newVarValue) return;

    if (Object.prototype.hasOwnProperty.call(form.variables, trimmedKey)) {
      toast.error("Variable already exists");
      return;
    }

    updateField("variables", {
      ...form.variables,
      [trimmedKey]: newVarValue,
    });
    setNewVarKey("");
    setNewVarValue("");
  }

  function handleRemoveVariable(key: string) {
    setChanged(true);
    setForm((prev) => {
      const updatedVariables = { ...prev.variables };
      delete updatedVariables[key];
      return { ...prev, variables: updatedVariables };
    });
    if (editingKey === key) setEditingKey(null);
  }

  function startEditVariable(key: string, value: string) {
    setEditingKey(key);
    setEditKey(key);
    setEditValue(value);
  }

  function cancelEditVariable() {
    setEditingKey(null);
  }

  /** Enter saves, Escape cancels — shared by the edit-key and edit-value inputs. */
  function handleEditVariableKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      saveEditVariable();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEditVariable();
    }
  }

  function withEdited(variables: Record<string, string>): VariableEdit {
    if (editingKey === null) return { variables };
    const trimmedKey = editKey.trim();
    if (!trimmedKey || !editValue) {
      return { error: "Give the variable a name and a value" };
    }
    if (
      trimmedKey !== editingKey &&
      Object.prototype.hasOwnProperty.call(variables, trimmedKey)
    ) {
      return { error: "Variable already exists" };
    }
    const updated = { ...variables };
    delete updated[editingKey];
    updated[trimmedKey] = editValue;
    return { variables: updated };
  }

  function saveEditVariable() {
    if (editingKey === null) return;
    const result = withEdited(form.variables);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    updateField("variables", result.variables);
    setEditingKey(null);
  }

  function completed(): EnvironmentFormData | null {
    let variables = form.variables;
    const typed = withTyped(variables, newVarKey, newVarValue);
    if ("error" in typed) {
      toast.error(typed.error);
      return null;
    }
    const added = typed.variables !== variables;
    variables = typed.variables;

    let edited = false;
    if (
      editingKey !== null &&
      (editKey !== editingKey || editValue !== form.variables[editingKey])
    ) {
      const result = withEdited(variables);
      if ("error" in result) {
        toast.error(result.error);
        return null;
      }
      variables = result.variables;
      edited = true;
    }

    if (added) {
      setNewVarKey("");
      setNewVarValue("");
    }
    if (edited) {
      setEditingKey(null);
    }
    if (added || edited) {
      updateField("variables", variables);
    }
    return { ...form, variables };
  }

  return {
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
  };
}
