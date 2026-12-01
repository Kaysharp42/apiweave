export interface RunTimelineProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string | null;
  runId: string | null;
  /**
   * Node id → node label, from the canvas. A run records only the node id, so
   * the name is looked up here; a missing label (a node deleted since the run)
   * falls back to the id.
   */
  readonly nodeLabels?: Readonly<Record<string, string>>;
}
