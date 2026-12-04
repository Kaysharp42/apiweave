/**
 * What a `FormField` tells the controls it wraps: the id its label points at
 * and the hint or error id. Only one control may carry the id, so each
 * control registers and the first one registered (`owner`) takes it.
 */
export interface FieldControl {
  readonly id: string;
  readonly describedBy?: string;
  /** The field is in error: the control that carries `id` is invalid. */
  readonly invalid: boolean;
  /** The registration key of the control that carries `id`, once known. */
  readonly owner: string | null;
  /** Registers a control by its key; returns the unregister function. */
  readonly register: (key: string) => () => void;
}
