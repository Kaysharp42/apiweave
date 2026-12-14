import { useState, useCallback } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "./atoms/Button";
import { Input } from "./atoms/Input";
import { FormField } from "./molecules/FormField";
import { encryptSecretValue } from "../utils/encryptSecretValue";
import {
  fetchScopedPublicKey,
  postScopedEncryptedSecret,
} from "../hooks/useSecretValues";
import type { SecretFormProps } from "../types/SecretFormProps";

/**
 * SecretForm — fetches the scope's public key, encrypts the value with
 * libsodium sealed-box, and stores the sealed bytes.
 *
 * The plaintext value is cleared from state immediately after submission.
 */
export function SecretForm({
  scopeType,
  scopeId,
  workspaceId,
  existingNames,
  onCreated,
  existingSecretId,
  className = "",
  defaultName = "",
}: SecretFormProps) {
  const [name, setName] = useState(defaultName);
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [valueError, setValueError] = useState<string | null>(null);

  const isUpdate = !!existingSecretId;

  const validate = useCallback((): boolean => {
    let valid = true;
    setNameError(null);
    setValueError(null);

    if (!name.trim()) {
      setNameError("Secret name is required");
      valid = false;
    } else {
      const trimmed = name.trim();
      const firstChar = trimmed[0];
      if (!/[A-Za-z_]/.test(firstChar ?? "")) {
        setNameError("Secret name must start with a letter or underscore");
        valid = false;
      } else if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
        const invalidChar = trimmed.match(/[^A-Za-z0-9_]/);
        setNameError(
          invalidChar
            ? `Secret name cannot contain "${invalidChar[0]}" — only letters, digits, and underscores are allowed`
            : "Secret name can only contain letters, digits, and underscores",
        );
        valid = false;
      } else if (!isUpdate && existingNames?.includes(trimmed)) {
        setNameError(`A secret named "${trimmed}" already exists here`);
        valid = false;
      }
    }

    if (!value) {
      setValueError("Secret value is required");
      valid = false;
    }

    return valid;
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

      let step = "Failed to fetch encryption key";
      try {
        const publicKeyInfo = await fetchScopedPublicKey(
          scopeType,
          scopeId,
          workspaceId,
        );

        step = "Failed to encrypt secret value";
        const sealed = await encryptSecretValue(value, {
          keyId: publicKeyInfo.keyId,
          publicKey: publicKeyInfo.publicKey,
          algorithm: "libsodium-sealed-box",
        });

        setValue("");

        step = "Failed to save secret";
        await postScopedEncryptedSecret({
          scopeType,
          scopeId,
          ...(workspaceId ? { workspaceId } : {}),
          name: name.trim(),
          sealed,
          keyId: publicKeyInfo.keyId,
        });

        setName("");
        setValue("");
        onCreated();
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        setError(`${step}: ${reason}`);
      } finally {
        setSubmitting(false);
      }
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
