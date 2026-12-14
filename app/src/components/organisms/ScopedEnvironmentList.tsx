import {
  Pencil,
  Trash2,
  Copy,
  ArrowLeftRight,
  Star,
} from "lucide-react";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { EmptyState } from "../molecules/EmptyState";
import { ListRow } from "../molecules/ListRow";
import { RowList } from "../molecules/RowList";
import type { ScopedEnvironmentListProps } from "../../types";

/**
 * One workspace's environments as a `RowList` inside a `Card flush`.
 *
 * Only the active workspace's environments can be edited, deleted or made the
 * default, so a read-only group offers copy and move and nothing else. Every row action names
 * its row, so a keyboard or screen-reader user can tell four "Delete" buttons
 * apart.
 */
export function ScopedEnvironmentList({
  environments,
  onSelect,
  onCreate,
  onEdit,
  onDelete,
  onSetDefault,
  onDuplicate,
  onMove,
  readOnly = false,
  selectedId,
}: ScopedEnvironmentListProps) {
  if (environments.length === 0) {
    return (
      <EmptyState
        title={readOnly ? "No environments" : "No environments yet"}
        description={
          readOnly
            ? "This workspace has no environments of its own."
            : "Create one to give your workflows a set of variables to run against."
        }
        {...(onCreate !== undefined && !readOnly
          ? {
              action: (
                <Button variant="secondary" size="sm" onClick={onCreate}>
                  New environment
                </Button>
              ),
            }
          : {})}
        className="py-6"
      />
    );
  }

  return (
    <RowList>
      {environments.map((env) => (
        <ListRow
          key={env.environmentId}
          title={env.name}
          {...(env.isDefault
            ? {
                badges: (
                  <Badge variant="secondary" size="xs">
                    <Star className="h-3 w-3" aria-hidden="true" />
                    Default
                  </Badge>
                ),
              }
            : {})}
          {...(env.description ? { meta: env.description } : {})}
          selected={env.environmentId === selectedId}
          onSelect={() => onSelect(env)}
          actions={
            <>
              {!readOnly && (
                <IconButton
                  tooltip={`Edit ${env.name}`}
                  size="xs"
                  onClick={() => onEdit(env)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              )}
              {!readOnly && !env.isDefault && onSetDefault !== undefined && (
                <IconButton
                  tooltip={`Set ${env.name} as default`}
                  size="xs"
                  onClick={() => onSetDefault(env)}
                >
                  <Star className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              )}
              {onDuplicate !== undefined && (
                <IconButton
                  tooltip={`Duplicate ${env.name}`}
                  size="xs"
                  onClick={() => onDuplicate(env)}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              )}
              {onMove !== undefined && (
                <IconButton
                  tooltip={`Move ${env.name} to another workspace`}
                  size="xs"
                  onClick={() => onMove(env)}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              )}
              {!readOnly && (
                <IconButton
                  tooltip={
                    env.isDefault
                      ? `${env.name} is the default environment and cannot be deleted`
                      : `Delete ${env.name}`
                  }
                  size="xs"
                  variant="error"
                  disabled={env.isDefault}
                  onClick={() => onDelete(env)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              )}
            </>
          }
        />
      ))}
    </RowList>
  );
}
