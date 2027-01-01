export interface StepEditToolbarProps {
  /** Opens the full editor of this step, as a double-click on it does. */
  readonly onEdit: (nodeId: string) => void;
}
