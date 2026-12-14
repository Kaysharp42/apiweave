/** The message under each field of the secret form; `null` where the field is fine. */
export interface SecretFieldErrors {
  name: string | null;
  value: string | null;
}
