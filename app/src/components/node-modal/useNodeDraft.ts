import { useState } from "react";
import { normalizeHttpRequestConfig } from "./httpRequestConfigCompat";
import type {
  NodeEditorDraft,
  NodeModalHTTPRequestConfig,
  NodeModalNode,
} from "../../types";

/** A fresh draft of `node`: its data, with nothing edited yet. */
function draftFor(node: NodeModalNode): NodeEditorDraft {
  const working = { current: { ...node.data } as Record<string, unknown> };
  return { nodeId: node.id, working, applied: working.current };
}

function httpConfigFor(node: NodeModalNode): NodeModalHTTPRequestConfig {
  return normalizeHttpRequestConfig(
    (node.data.config || {}) as NodeModalHTTPRequestConfig,
  );
}

/** An HTTP node's config as the form edits it, mirrored into the draft. */
function useHttpConfigDraft(
  node: NodeModalNode,
  workingDataRef: NodeEditorDraft["working"],
) {
  const [httpConfig, setHttpConfig] = useState(() => httpConfigFor(node));

  const update = (newConfig: NodeModalHTTPRequestConfig) => {
    const normalizedConfig = normalizeHttpRequestConfig(newConfig);
    setHttpConfig(normalizedConfig);
    workingDataRef.current = {
      ...workingDataRef.current,
      config: { ...normalizedConfig },
    };
  };

  const patch = (change: Partial<NodeModalHTTPRequestConfig>) => {
    update({ ...httpConfig, ...change });
  };

  const addExtractor = (variableName: string, responsePath: string) => {
    patch({
      extractors: {
        ...(httpConfig.extractors ?? {}),
        [variableName]: responsePath,
      },
    });
  };

  const removeExtractor = (variableName: string) => {
    const extractors = { ...(httpConfig.extractors ?? {}) };
    delete extractors[variableName];
    patch({ extractors });
  };

  return {
    httpConfig,
    resetHttpConfig: () => setHttpConfig(httpConfigFor(node)),
    updateHttpConfig: update,
    patchHttpConfig: patch,
    addExtractor,
    removeExtractor,
  };
}

/**
 * The editor's unsaved edits to `node`. Panels write to
 * `workingDataRef.current` and repaint themselves; the type bar above them
 * reads that same object, so `notifyDraftChange` gives it a reason to
 * repaint. The save model is untouched: the draft is still applied by
 * `applyDraft`.
 */
export function useNodeDraft(
  node: NodeModalNode,
  onSave: (node: NodeModalNode) => void,
) {
  const [draft, setDraft] = useState(() => draftFor(node));
  const http = useHttpConfigDraft(node, draft.working);
  // A step hands the editor another node. Start over from it here, during
  // render, not in an effect: an effect runs after the new node's fields
  // have painted once beside the old node's request bar.
  if (draft.nodeId !== node.id) {
    setDraft(draftFor(node));
    http.resetHttpConfig();
  }
  const workingDataRef = draft.working;
  const [, setDraftRevision] = useState(0);

  const isUnapplied = (): boolean => workingDataRef.current !== draft.applied;

  const applyDraft = () => {
    if (workingDataRef.current === draft.applied) return;
    draft.applied = workingDataRef.current;
    onSave({
      ...node,
      data: workingDataRef.current as unknown as NodeModalNode["data"],
    });
  };

  return {
    ...http,
    workingDataRef,
    isUnapplied,
    applyDraft,
    notifyDraftChange: () => setDraftRevision((revision) => revision + 1),
    handleLabelChange: (newLabel: string) => {
      workingDataRef.current = { ...workingDataRef.current, label: newLabel };
    },
  };
}
