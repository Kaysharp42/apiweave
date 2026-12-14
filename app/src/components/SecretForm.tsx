import { useState, useCallback } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "./atoms/Button";
import { Input } from "./atoms/Input";
import { FormField } from "./molecules/FormField";
import { sealAndStoreSecret } from "../utils/sealAndStoreSecret";
import { validateSecretFields } from "../utils/validateSecretFields";
import type { SecretFormProps } from "../types/SecretFormProps";

/**
 * SecretForm — fetches the scope's public key, encrypts the value with
 * libsodium sealed-box, and stores the sealed bytes.
 *
 * The plaintext value is cleared from state immediately after submission.
 */
export function SecretForm(props: SecretFormProps) {
  const {
    scopeType,
    scopeId,
    workspaceId,
    existingNames,
    onCreated,
    existingSecretId,
    className = "",
    defaultName = "",
  } = props;
  const [name, setName] = useState(defaultName);
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [valueError, setValueError] = useState<string | null>(null);

  const isUpdate = !!existingSecretId;

  const validate = useCallback((): boolean => {
    const errors = validateSecretFields(name, value, existingNames, isUpdate);
    setNameError(errors.name);
    setValueError(errors.value);
    return errors.name === null && errors.value === null;
  }, [name, value, existingNames, isUpdate]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!validate()) return;

      if (!scopeId) {
        setError(
          "Workspace is still loading. Please wait a moment and try again.",
        );
        return;
      }

      setSubmitting(true);
      setError(null);

      const failure = await sealAndStoreSecret(
        { scopeType, scopeId, workspaceId, name: name.trim(), value },
        setValue,
      );
      setSubmitting(false);
      if (failure !== null) {
        setError(failure);
        return;
      }
      setName("");
      setValue("");
      onCreated();
    },
    [
      validate,
      scopeType,
      scopeId,
      workspaceId,
      name,
      value,
      onCreated,
    ],
  );

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className={`space-y-4 ${className}`}
    >
      <FormField
        label="Secret name"
        required
        {...(nameError && { error: nameError })}
        hint="Letters, digits, underscores — must start with a letter or underscore"
      >
        <Input
          type="text"
          placeholder="API_TOKEN"
          value={name}
          onChange={(e) => setName((e.target as HTMLInputElement).value)}
          disabled={submitting}
          className="font-mono"
        />
      </FormField>

      <FormField
        label="Secret value"
        required
        {...(valueError && { error: valueError })}
        hint="Encrypted client-side before sending"
      >
        <Input
          type="password"
          placeholder="Enter secret value"
          value={value}
          onChange={(e) => setValue((e.target as HTMLInputElement).value)}
          disabled={submitting}
          autoComplete="new-password"
        />
      </FormField>

      {error && (
        <div
          className="text-body text-status-error flex items-center gap-1.5"
          role="alert"
        >
          <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={submitting}
          disabled={submitting}
        >
          {isUpdate ? "Update secret" : "Add secret"}
        </Button>
      </div>
    </form>
  );
}
