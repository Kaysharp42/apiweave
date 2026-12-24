import type { ScopedEnvironment } from "./ScopedEnvironment";
import type { EnvironmentFormData } from "./EnvironmentFormData";

export interface EnvironmentFormProps {
  /** Existing environment to edit. Undefined for create mode. */
  environment?: ScopedEnvironment;
  /** Called when the form is submitted. */
  onSubmit: (data: EnvironmentFormData) => void | Promise<void>;
  /** Called when the user cancels. */
  onCancel: () => void;
  /** Whether the form is submitting. */
  submitting?: boolean;
  /** Sibling environments in the same workspace, for the base-environment picker. */
  availableEnvironments?: ScopedEnvironment[];
  className?: string;
  /** The workspace the environment is saved to. */
  readonly workspaceId?: string | null;
}

export type { EnvironmentFormData };
