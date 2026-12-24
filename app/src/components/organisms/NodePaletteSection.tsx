import { useState, type DragEvent } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { NodePaletteMethodBadge } from "../../constants/NodePalette";
import { apiweave } from "../../utils/apiweaveClient";
import { recordChanged } from "../../utils/recordFields";
import { useUnappliedChanges } from "../../hooks/useUnappliedChanges";
import type { NodePaletteItem, NodePaletteSectionProps } from "../../types";

export function NodePaletteSection({
  section,
  workspaceId,
  onDragStart,
  onSelect,
  onRenamePreset,
  onDeletePreset,
  defaultOpen,
}: NodePaletteSectionProps) {
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  // The name the rename was started on: a reload changes the list under it.
  const [openedName, setOpenedName] = useState("");
  const Icon = section.icon;
  const renaming = () =>
    section.nodes.find(
      (node) => editingPresetId !== null && node.presetId === editingPresetId,
    );
  useUnappliedChanges(
    workspaceId,
    () => (renaming()?.label ?? draftName) !== draftName,
    {
      name: () => renaming()?.label ?? "a preset",
      changed: async () =>
        editingPresetId !== null && workspaceId
          ? recordChanged(openedName, async () => {
              const { items } = await apiweave.nodePresets.list(workspaceId);
              return items.find((p) => p.presetId === editingPresetId)?.name;
            })
          : false,
      discard: () => setEditingPresetId(null),
    },
  );

  const commitRename = (presetId: string, previous: string): void => {
    const trimmed = draftName.trim();
    setEditingPresetId(null);
    if (!trimmed || trimmed === previous) return;
    onRenamePreset(presetId, trimmed, previous);
  };

  const handleDragStart = (event: DragEvent, node: NodePaletteItem): void => {
    onDragStart(event, node);
  };

  return (
    <div className="collapse collapse-arrow rounded-none border-b border-border last:border-b-0">
      <input
        type="checkbox"
        defaultChecked={defaultOpen}
        aria-label={`Toggle ${section.title}`}
      />
      <div className="collapse-title text-body font-medium py-2 min-h-0 flex items-center gap-2 text-text-primary">
        <Icon className="w-4 h-4 text-text-secondary shrink-0" />
        <span>{section.title}</span>
        <span className="ml-auto rounded-full border border-border px-1.5 py-0.5 text-2xs font-mono text-text-secondary">
          {section.nodes.length}
        </span>
      </div>
      <div className="collapse-content px-2 pb-1">
        <div className="space-y-0.5">
          {section.nodes.map((node) => {
            const isEditing = node.presetId === editingPresetId;
            const showPresetActions = node.presetId !== undefined && !isEditing;
            const rowClassName =
              "group flex w-full flex-col gap-0.5 rounded-xs border border-transparent px-2.5 py-1.5 text-left transition-colors motion-reduce:transition-none hover:border-border hover:bg-surface-overlay";

            const nodeContents = (
              <>
                <div className="flex items-center gap-1.5 text-body text-text-primary">
                  {node.method && (
                    <span
                      className={`inline-block px-1.5 py-0.5 text-2xs font-mono border rounded-xs ${NodePaletteMethodBadge[node.method] ?? "text-primary bg-primary/10 border-primary/30"}`}
                    >
                      {node.method}
                    </span>
                  )}
                  {isEditing ? (
                    <input
                      autoFocus
                      type="text"
                      value={draftName}
                      onChange={(event) => setDraftName(event.target.value)}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter") {
                          commitRename(node.presetId!, node.label);
                        } else if (event.key === "Escape") {
                          setEditingPresetId(null);
                        }
                      }}
                      onBlur={() => setEditingPresetId(null)}
                      aria-label={`New name for ${node.label}`}
                      className="min-w-0 flex-1 rounded-xs border border-border bg-surface-raised px-1.5 py-0.5 text-body text-text-primary transition-[border-color,outline] duration-chrome-fast ease-chrome focus:border-primary focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset) motion-reduce:transition-none"
                    />
                  ) : (
                    <span className="font-medium truncate">{node.label}</span>
                  )}
                  {showPresetActions && (
                    <span className="ml-auto flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpenedName(node.label);
                          setDraftName(node.label);
                          setEditingPresetId(node.presetId!);
                        }}
                        className="rounded-xs p-0.5 text-text-muted opacity-0 transition-colors hover:bg-surface-overlay hover:text-text-primary focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset) group-hover:opacity-100 motion-reduce:transition-none"
                        title={`Rename preset \"${node.label}\"`}
                        aria-label={`Rename preset ${node.label}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeletePreset(node.presetId!, node.label);
                        }}
                        className="rounded-xs p-0.5 text-text-muted opacity-0 transition-colors hover:bg-status-error/10 hover:text-status-error focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset) group-hover:opacity-100 motion-reduce:transition-none"
                        title={`Delete preset \"${node.label}\"`}
                        aria-label={`Delete preset ${node.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  )}
                </div>
                {node.description && (
                  <span className="text-xs text-text-secondary truncate">
                    {node.description}
                  </span>
                )}
              </>
            );

            return (
              <div
                key={node.presetId ?? `${node.type}-${node.label}`}
                role="menuitem"
                tabIndex={isEditing ? -1 : 0}
                draggable={!isEditing}
                onDragStart={(event) => handleDragStart(event, node)}
                onClick={() => {
                  if (!isEditing) onSelect(node);
                }}
                onKeyDown={(event) => {
                  if (isEditing || (event.key !== "Enter" && event.key !== " "))
                    return;
                  event.preventDefault();
                  onSelect(node);
                }}
                className={`${rowClassName} cursor-pointer focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:-outline-offset-2 active:cursor-grabbing`}
                title={`Click to add ${node.label}, or drag it onto the canvas`}
              >
                {nodeContents}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
