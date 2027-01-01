import { useEffect, useImperativeHandle, useRef } from "react";
import { Modal } from "./molecules/Modal";
import { NodeModalShell } from "./node-modal";
import { HttpRequestBar } from "./node-modal/HttpRequestBar";
import { NodeConfigPanel } from "./node-modal/NodeConfigPanel";
import { NodeResponsePane } from "./node-modal/NodeResponsePane";
import { useNodeEditorTabs } from "./node-modal/nodeEditorTabs";
import { renderTypeBar, useWorkflowTargetLabel } from "./node-modal/NodeTypeBar";
import { useNodeDraft } from "./node-modal/useNodeDraft";
import { useUnappliedChanges } from "../hooks/useUnappliedChanges";
import { matchShortcut } from "../constants/keyboardShortcuts";
import type {
  NodeModalProps,
  NodeEditorHandle,
  NodeEditorProps,
  NodeEditorSteps,
} from "../types";

/** The save shortcut works inside the editor too, including in its text fields: apply the draft, then run the canvas's normal explicit save. */
function useSaveShortcut(applyDraft: () => void, onSaveWorkflow: () => void) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (matchShortcut(event) !== "save") return;
      event.preventDefault();
      applyDraft();
      onSaveWorkflow();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });
}

/**
 * The editor. It stays mounted while Previous/Next step from node to node, so
 * the title bar, the tabs and the split between the form and the response do
 * not rebuild (a fresh split lays itself out a frame late, drawing the
 * response over the form). What belongs to one node is keyed by its id in
 * the shell, so each panel there still seeds its state from the node it shows.
 */
function NodeEditor({
  ref,
  nameRef,
  node,
  onClose,
  onSave,
  onSaveWorkflow,
  steps,
  ...scope
}: NodeEditorProps) {
  const {
    workspaceId,
    currentWorkflowId,
    getNodeOutput,
    onShowInAnswer,
    getNodeLabel,
  } = scope;
  const draft = useNodeDraft(node, onSave);
  const { workingDataRef, applyDraft, httpConfig } = draft;
  const draftConfig = (workingDataRef.current.config ?? {}) as Record<
    string,
    unknown
  >;
  const targetLabel = useWorkflowTargetLabel(
    node.type,
    workspaceId,
    draftConfig,
  );
  const { activeTabs, tabs, activeTab, onTabChange } = useNodeEditorTabs(
    node.type,
    Object.keys(httpConfig.extractors ?? {}).length,
  );

  // Escape, an outside click and the close button keep the draft, the way
  // Previous/Next already do; only Cancel throws it away.
  const handleClose = () => {
    applyDraft();
    onClose();
  };

  useUnappliedChanges(workspaceId, draft.isUnapplied, {
    workflowId: currentWorkflowId,
    discard: onClose,
  });
  useImperativeHandle(ref, () => ({ close: handleClose }));
  useSaveShortcut(applyDraft, onSaveWorkflow);

  // Stepping keeps the draft, the way closing does.
  const shellSteps: NodeEditorSteps = {
    ...steps,
    onStep: (direction, target) => {
      applyDraft();
      steps.onStep(direction, target);
    },
  };

  return (
    <NodeModalShell
      nodeId={node.id}
      nodeType={node.type}
      nodeLabel={node.data.label || ""}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={onTabChange}
      onLabelChange={draft.handleLabelChange}
      onClose={handleClose}
      onCancel={onClose}
      onSave={handleClose}
      steps={shellSteps}
      nameRef={nameRef}
      requestBar={
        node.type === "http-request" ? (
          <HttpRequestBar config={httpConfig} onPatch={draft.patchHttpConfig} />
        ) : (
          renderTypeBar(node.type, draftConfig, targetLabel)
        )
      }
      responsePane={
        <NodeResponsePane
          node={node}
          httpConfig={httpConfig}
          onAddExtractor={draft.addExtractor}
          onRemoveExtractor={draft.removeExtractor}
          workspaceId={workspaceId}
          getNodeOutput={getNodeOutput}
        />
      }
    >
      <NodeConfigPanel
        node={node}
        workingDataRef={workingDataRef}
        tabs={activeTabs}
        httpConfig={httpConfig}
        onHttpConfigChange={draft.updateHttpConfig}
        onDraftChange={draft.notifyDraftChange}
        workspaceId={workspaceId}
        currentWorkflowId={currentWorkflowId}
        getNodeOutput={getNodeOutput}
        onShowInAnswer={onShowInAnswer}
        getNodeLabel={getNodeLabel}
      />
    </NodeModalShell>
  );
}

/**
 * The node editor's dialog. It stays open while the editor steps from node to
 * node, so a step does not replay the dialog's open transition or flash the
 * backdrop.
 */
export function NodeModal({ open, ...editor }: NodeModalProps) {
  const editorRef = useRef<NodeEditorHandle | null>(null);
  const nameLabelRef = useRef<HTMLElement | null>(null);

  return (
    <Modal
      isOpen={open}
      onClose={() => editorRef.current?.close()}
      title=""
      size="fullscreen"
      scrollable={false}
      showClose={false}
      initialFocus={nameLabelRef}
      className="max-w-[1800px]!"
    >
      <NodeEditor ref={editorRef} nameRef={nameLabelRef} {...editor} />
    </Modal>
  );
}

export default NodeModal;
