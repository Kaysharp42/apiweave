import { Fragment, useState } from "react";
import { Allotment } from "allotment";
import "allotment/dist/style.css";
import { Tooltip } from "../atoms/Tooltip";
import { Eye, PanelRightClose, PanelRightOpen } from "lucide-react";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { PanelTabs } from "../molecules/PanelTabs";
import { NodeModalTitleBar } from "./NodeModalTitleBar";
import type {
  NodeModalRequestBarProps,
  NodeModalResponsePaneProps,
  NodeModalShellProps,
  NodeModalVerticalTabsProps,
} from "../../types";

export function NodeModalRequestBar({ children }: NodeModalRequestBarProps) {
  return (
    <div
      data-node-modal-request-bar=""
      className="sticky top-0 z-20 flex min-h-14 shrink-0 items-center border-b border-border bg-surface-raised px-4 py-2"
    >
      {children}
    </div>
  );
}

export function NodeModalVerticalTabs({
  tabs,
  activeTab,
  onTabChange,
}: NodeModalVerticalTabsProps) {
  return (
    <div className="shrink-0 border-b border-border px-4 py-2">
      <PanelTabs tabs={tabs} activeTab={activeTab} onTabChange={onTabChange} />
    </div>
  );
}

export function NodeModalResponsePane({
  children,
  title = "Response",
  onHide,
}: NodeModalResponsePaneProps) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-raised">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-text-primary">
          <Eye className="h-4 w-4 text-text-muted" aria-hidden="true" />
          {title}
        </div>
        {onHide && (
          <IconButton
            tooltip="Hide response"
            size="sm"
            variant="ghost"
            onClick={onHide}
          >
            <PanelRightClose className="h-4 w-4" />
          </IconButton>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
}

/** The Cancel and Save strip under the editor. */
function NodeModalFooter({
  onCancel,
  onSave,
}: Pick<NodeModalShellProps, "onCancel" | "onSave">) {
  return (
    <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
      <Button onClick={onCancel} variant="ghost">
        Cancel
      </Button>
      <Button onClick={onSave} variant="primary">
        Save
      </Button>
    </div>
  );
}

/**
 * The node editor's layout. It stays mounted while the editor steps from node
 * to node: only the parts keyed by `nodeId` are rebuilt, so the split keeps
 * its sizes and the response pane stays open or hidden as it was.
 */
export function NodeModalShell(props: NodeModalShellProps) {
  const { nodeId, tabs, activeTab, onTabChange, requestBar } = props;
  const [responseCollapsed, setResponseCollapsed] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 768,
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-raised">
      <NodeModalTitleBar
        nodeId={nodeId}
        nodeType={props.nodeType}
        nodeLabel={props.nodeLabel}
        onLabelChange={props.onLabelChange}
        onClose={props.onClose}
        steps={props.steps}
        nameRef={(element) => {
          props.nameRef.current = element;
        }}
      />

      {requestBar != null && (
        <NodeModalRequestBar>
          <Fragment key={nodeId}>{requestBar}</Fragment>
        </NodeModalRequestBar>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        {/* A node type with no tabs gets no band: an empty strip is chrome
            with nothing in it. */}
        {tabs.length > 0 && (
          <NodeModalVerticalTabs
            tabs={tabs}
            activeTab={activeTab}
            onTabChange={onTabChange}
          />
        )}
        <div className="relative min-h-0 min-w-0 flex-1 bg-surface">
          <Allotment className="h-full">
            <Allotment.Pane
              minSize={360}
              preferredSize={responseCollapsed ? "100%" : "58%"}
            >
              {/* Keyed so the next node's form starts at its top, not at the
                  previous node's scroll position. */}
              <div
                key={nodeId}
                className={`h-full min-h-0 overflow-y-auto p-4 ${responseCollapsed ? "pr-12" : ""}`}
              >
                {props.children}
              </div>
            </Allotment.Pane>
            {!responseCollapsed && (
              <Allotment.Pane minSize={340} preferredSize="42%">
                <NodeModalResponsePane
                  onHide={() => setResponseCollapsed(true)}
                >
                  <Fragment key={nodeId}>{props.responsePane}</Fragment>
                </NodeModalResponsePane>
              </Allotment.Pane>
            )}
          </Allotment>
          {responseCollapsed && (
            <Tooltip content="Show response" placement="left">
              <button
                type="button"
                onClick={() => setResponseCollapsed(false)}
                aria-label="Show response"
                className="absolute right-0 top-0 z-30 flex h-full w-9 flex-col items-center justify-center gap-3 border-l border-border bg-surface-raised text-text-secondary transition-colors duration-chrome-fast ease-chrome hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
              >
                <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
                <span
                  className="text-xs font-semibold"
                  style={{ writingMode: "vertical-rl" }}
                >
                  Response
                </span>
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      <NodeModalFooter onCancel={props.onCancel} onSave={props.onSave} />
    </div>
  );
}
