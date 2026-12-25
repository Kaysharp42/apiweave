import type { LucideIcon } from "lucide-react";

export interface PromptDialogProps {
  open?: boolean;
  onClose: () => void;
  onSubmit: (value: string) => void;
  title?: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  submitLabel?: string;
  cancelLabel?: string;
  /** The icon beside the title. Defaults to a document, for the naming prompts this dialog mostly serves. */
  icon?: LucideIcon;
  /** The answer may hold `{{…}}` references: complete them as they are typed. */
  completeReferences?: boolean;
  /** Set when the answer is written to this workspace: a changed one is unsaved work. */
  /** The stored value that `defaultValue` was taken from, as it is now. */
  readonly readCurrent?: (() => Promise<string | undefined>) | undefined;
  readonly workspaceId?: string | null;
}
