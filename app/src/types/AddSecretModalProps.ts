export interface AddSecretModalProps {
  isOpen: boolean;
  onClose: () => void;
  environmentId: string;
  environmentName: string;
  /** The workspace that owns the environment — every secret call is authorized against it. */
  workspaceId: string | undefined;
  /** Names the environment already holds: the form refuses to add one of them. */
  existingNames: readonly string[];
  /** Called after the secret is saved, once the modal has closed. */
  onCreated: () => void;
}
