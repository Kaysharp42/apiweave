import type { SecretScopeType } from "./SecretScopeType";

export interface SecretFormProps {
  scopeType: SecretScopeType;
  scopeId: string;
  /** The workspace that owns an environment scope — every secret call is authorized against it. */
  workspaceId?: string;
  /** Names the scope already holds: adding one of them would silently replace its value, so the form refuses. */
  existingNames?: readonly string[];
  onCreated: () => void;
  existingSecretId?: string;
  className?: string;
  /** The name the form opens with, such as a placeholder a recorded step already refers to. */
  defaultName?: string;
}
