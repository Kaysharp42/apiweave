import { useMemo, useState, type DragEvent } from "react";
import { Search, X } from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import { toast } from "sonner";
import useNodePresetStore from "../../stores/NodePresetStore";
import {
  filterNodeSections,
  useNodePaletteSections,
} from "../../hooks/useNodePaletteSections";
import {
  getNextNodeFilterValue,
  shouldClearNodeFilter,
} from "../../utils/nodeFilterBehavior";
import { NodePaletteSection } from "./NodePaletteSection";
import type { NodePaletteItem, NodePaletteProps } from "../../types";

export function NodePalette({
  workspaceId,
  onDragStart,
  onSelect,
  autoFocusFilter,
}: NodePaletteProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const allSections = useNodePaletteSections(workspaceId);

  const renamePreset = (
    presetId: string,
    name: string,
    previous: string,
  ): void => {
    void useNodePresetStore
      .getState()
      .renamePreset(workspaceId, presetId, name)
      .then(() => toast.success(`Renamed preset to "${name}"`))
      .catch((error: unknown) =>
        toast.error(
          error instanceof Error
            ? `Could not rename "${previous}": ${error.message}`
            : `Could not rename "${previous}"`,
        ),
      );
  };

  const deletePreset = (presetId: string, name: string): void => {
    void useNodePresetStore
      .getState()
      .deletePreset(workspaceId, presetId)
      .then(() => toast.success(`Deleted preset "${name}"`))
      .catch((error: unknown) =>
        toast.error(
          error instanceof Error
            ? `Could not delete preset: ${error.message}`
            : "Could not delete preset",
        ),
      );
  };

  const filteredSections = useMemo(
    () => filterNodeSections(allSections, searchQuery),
    [allSections, searchQuery],
  );

  const handleDragStart = (event: DragEvent, node: NodePaletteItem): void => {
    event.dataTransfer.setData("application/reactflow", node.type);
    if (node.method) {
      event.dataTransfer.setData("application/reactflow-method", node.method);
    }
    if (node.config) {
      event.dataTransfer.setData(
        "application/reactflow-node-template",
        JSON.stringify({
          type: node.type,
          label: node.label,
          config: node.config,
        }),
      );
    }
    event.dataTransfer.effectAllowed = "move";
    onDragStart?.();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border p-3">
        <h3 className="mb-2 text-body font-semibold tracking-[-0.01em] text-text-primary">
          Add nodes
          <span className="ml-1 text-xs font-normal text-text-secondary">
            — click or drag
          </span>
        </h3>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
          <Input
            type="text"
            autoFocus={autoFocusFilter}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            aria-label="Filter nodes"
            onKeyDown={(event) => {
              if (shouldClearNodeFilter({ key: event.key })) {
                setSearchQuery((currentValue) =>
                  getNextNodeFilterValue({ currentValue, key: event.key }),
                );
              }
            }}
            placeholder="Filter nodes…"
            className="pl-8 pr-8"
          />
          {searchQuery && (
            <IconButton
              size="xs"
              tooltip="Clear node filter"
              onClick={() =>
                setSearchQuery((currentValue) =>
                  getNextNodeFilterValue({
                    currentValue,
                    clearRequested: true,
                  }),
                )
              }
              className="absolute right-2 top-1/2 -translate-y-1/2"
            >
              <X className="h-3.5 w-3.5" />
            </IconButton>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {filteredSections.length === 0 ? (
          <div className="p-4 text-center text-body text-text-secondary">
            No nodes match &quot;{searchQuery}&quot;
          </div>
        ) : (
          filteredSections.map((section) => (
            <NodePaletteSection
              key={section.key}
              section={section}
              onDragStart={handleDragStart}
              onSelect={onSelect}
              onRenamePreset={renamePreset}
              onDeletePreset={deletePreset}
              defaultOpen={!searchQuery}
            />
          ))
        )}
      </div>
    </div>
  );
}
