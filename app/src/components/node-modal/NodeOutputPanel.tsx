import { useState } from "react";
import { JsonViewer } from "json-edit-react";
import { Braces, FileCode, FileText } from "lucide-react";
import { EmptyState } from "../molecules/EmptyState";
import { StatusBadge } from "../molecules/StatusBadge";
import type { StatusBadgeProps } from "../../types";
import type { NodeOutputPanelProps } from "../../types/NodeOutputPanelProps";
import { JSON_EDITOR_THEME } from "../../constants/jsonEditorTheme";
import {
  JSON_TREE_ACTION_RESET,
  JSON_TREE_COPY_BUTTON,
} from "../molecules/JsonTreeActions";
import { Segmented } from "../molecules/Segmented";

type NodeOutputTab = "tree" | "raw";

function isEmptyOutput(output: unknown | null): boolean {
  return output === null || output === undefined || output === "";
}

function isTreeOutput(
  output: unknown,
): output is Record<string, unknown> | unknown[] {
  return typeof output === "object" && output !== null;
}

function stringifyOutput(output: unknown): string {
  return typeof output === "string" ? output : JSON.stringify(output, null, 2);
}

function normalizeStatus(status: string): StatusBadgeProps["status"] {
  if (
    status === "running" ||
    status === "success" ||
    status === "error" ||
    status === "warning" ||
    status === "info"
  )
    return status;
  return "idle";
}

const NODE_OUTPUT_TREE_CUSTOM_BUTTONS = [JSON_TREE_COPY_BUTTON];

export function NodeOutputPanel({
  output,
  executionStatus = "idle",
  review,
}: NodeOutputPanelProps) {
  const [activeTab, setActiveTab] = useState<NodeOutputTab>("tree");

  const showTree =
    activeTab === "tree" && !isEmptyOutput(output) && isTreeOutput(output);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-text-primary">
            Node output
          </h3>
        </div>
        <StatusBadge status={normalizeStatus(executionStatus)} size="sm" />
      </div>

      {isEmptyOutput(output) ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <EmptyState
            icon={
              <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
            }
            title="No output yet"
            description="Run the workflow to see results here."
            className="min-h-40 py-8"
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
          {review}
          <Segmented
            ariaLabel="Output view"
            size="sm"
            className="self-start"
            options={[
              {
                value: "tree",
                label: "Tree",
                icon: <Braces />,
                disabled: !isTreeOutput(output),
              },
              { value: "raw", label: "Raw", icon: <FileCode /> },
            ]}
            value={activeTab}
            onChange={setActiveTab}
          />

          {showTree ? (
            <div
              className={`min-h-0 flex-1 overflow-auto rounded-(--aw-radius-md) bg-well p-3 shadow-inset ${JSON_TREE_ACTION_RESET}`}
            >
              <JsonViewer
                data={output}
                collapse={false}
                showCollectionCount={true}
                showClipboardButton={false}
                customButtons={NODE_OUTPUT_TREE_CUSTOM_BUTTONS}
                rootName="output"
                theme={JSON_EDITOR_THEME}
              />
            </div>
          ) : (
            <pre className="min-h-0 flex-1 overflow-auto rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs leading-relaxed text-text-primary whitespace-pre-wrap wrap-break-word shadow-inset">
              {stringifyOutput(output)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
