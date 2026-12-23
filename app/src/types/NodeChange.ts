/** One node that differs between two versions of a workflow. */
export interface NodeChange {
  readonly nodeId: string;
  /** The node's label, from whichever version has it; the id when neither has one. */
  readonly name: string;
  readonly kind: "added" | "removed" | "changed";
  /** For a changed node: which of its settings differ ("label", "type", or a config key). Empty otherwise. */
  readonly fields: readonly string[];
}
