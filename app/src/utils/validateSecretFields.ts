const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Why `name` cannot be a secret's name, or `null` when it can.
 *
 * A name is an identifier (letters, digits, underscores; not starting with a
 * digit), because it is written as `{{secrets.NAME}}`. When `existingNames` is
 * given, a name the scope already holds is refused too: writing it would
 * silently replace that secret's value.
 */
export function validateSecretName(
  name: string,
  existingNames?: readonly string[],
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Secret name is required";
  if (!/^[A-Za-z_]/.test(trimmed)) {
    return "Secret name must start with a letter or underscore";
  }
  if (!IDENTIFIER.test(trimmed)) {
    const invalidChar = trimmed.match(/[^A-Za-z0-9_]/);
    return invalidChar
      ? `Secret name cannot contain "${invalidChar[0]}" — only letters, digits, and underscores are allowed`
      : "Secret name can only contain letters, digits, and underscores";
  }
  if (existingNames?.includes(trimmed)) {
    return `A secret named "${trimmed}" already exists here`;
  }
  return null;
}

/** The message under each field of the secret form; `null` where the field is fine. */
export interface SecretFieldErrors {
  name: string | null;
  value: string | null;
}

/**
 * Validate both fields of the secret form. Updating replaces a secret on
 * purpose, so an update skips the duplicate check.
 */
export function validateSecretFields(
  name: string,
  value: string,
  existingNames: readonly string[] | undefined,
  isUpdate: boolean,
): SecretFieldErrors {
  return {
    name: validateSecretName(name, isUpdate ? undefined : existingNames),
    value: value ? null : "Secret value is required",
  };
}
