/** Config panels that replace `workingDataRef.current` report it, so a sibling (the node editor's type bar) can repaint from that same draft. */
export interface NodePanelDraftProps {
  /** Called after the panel writes the shared draft. */
  onDraftChange?: () => void;
}
