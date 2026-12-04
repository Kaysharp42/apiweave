import { useState, useEffect, useCallback, useRef } from "react";
import { ArrowLeftRight, Copy, Trash2, KeyRound } from "lucide-react";
import { IconButton } from "./atoms/IconButton";
import { Spinner } from "./atoms/Spinner";
import { ConfirmDialog } from "./molecules/ConfirmDialog";
import { EmptyState } from "./molecules/EmptyState";
import { ListRow } from "./molecules/ListRow";
import { Notice } from "./molecules/Notice";
import { RowList } from "./molecules/RowList";
import {
  deleteScopedSecret,
  listScopedSecrets,
} from "../hooks/useSecretValues";
import { formatTimestamp } from "../utils/formatTimestamp";
import type { Secret } from "../types";
import type { ScopedSecretListProps } from "../types/ScopedSecretListProps";

/**
 * The data side of the list: fetch the scope's secret metadata, keep delete
 * confirmation state, and re-fetch after a confirmed delete.
 */
function useScopedSecrets(
  scopeType: ScopedSecretListProps["scopeType"],
  scopeId: string,
  onChanged: () => void,
) {
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Secret | null>(null);
  const [deleting, setDeleting] = useState(false);

  /**
   * The scope the in-flight request belongs to.
   *
   * A secret name belongs to exactly one scope, and this list is rendered once
   * per workspace on the secrets page — so several fetches are in flight at
   * once and they do not finish in order. Without this, a slow response for one
   * workspace installs its secret names under another workspace's heading, and
   * every action offered on that row then names the wrong scope.
   */
  const inFlight = useRef("");

  const fetchSecrets = useCallback(async () => {
    const scopeKey = `${scopeType}:${scopeId}`;
    inFlight.current = scopeKey;
    setSecrets([]);
    setLoading(true);
    setError(null);
    try {
      const data = await listScopedSecrets(scopeType, scopeId);
      if (inFlight.current !== scopeKey) return;
      setSecrets(data);
    } catch (err) {
      if (inFlight.current !== scopeKey) return;
      const message =
        err instanceof Error ? err.message : "Failed to load secrets";
      setError(message);
    } finally {
      if (inFlight.current === scopeKey) setLoading(false);
    }
  }, [scopeType, scopeId]);

  useEffect(() => {
    void fetchSecrets();
  }, [fetchSecrets]);

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteScopedSecret(scopeType, scopeId, deleteTarget.name);
      setDeleteTarget(null);
      onChanged();
      await fetchSecrets();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to delete secret";
      setError(message);
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, scopeType, scopeId, onChanged, fetchSecrets]);

  return {
    secrets,
    loading,
    error,
    deleteTarget,
    setDeleteTarget,
    deleting,
    handleDelete,
  };
}

/**
 * ScopedSecretList — one scope's secrets as a metadata-only `RowList`.
 *
 * NEVER shows secret values or ciphertext. There is no Scope column: every row
 * here is a workspace secret, so the badge repeated the card's own heading.
 */
export function ScopedSecretList({
  scopeType,
  scopeId,
  onChanged,
  onSelect,
  onDuplicate,
  onMove,
  readOnly = false,
  selectedId,
  className = "",
}: ScopedSecretListProps) {
  const {
    secrets,
    loading,
    error,
    deleteTarget,
    setDeleteTarget,
    deleting,
    handleDelete,
  } = useScopedSecrets(scopeType, scopeId, onChanged);

  if (loading) {
    return (
      <div
        className="flex items-center justify-center gap-2 py-8 text-xs text-text-secondary"
        aria-label="Loading secrets"
      >
        <Spinner size="sm" /> Loading secrets…
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-3">
        <Notice tone="error">{error}</Notice>
      </div>
    );
  }

  if (secrets.length === 0) {
    return (
      <EmptyState
        icon={
          <KeyRound
            className="h-8 w-8 text-text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        }
        title="No secrets yet"
        description={
          readOnly
            ? "This workspace has no secrets of its own."
            : "Add a secret above. Values are encrypted before they leave this app."
        }
        className={["py-6", className].filter(Boolean).join(" ")}
      />
    );
  }

  return (
    <div className={className}>
      <RowList>
        {secrets.map((secret) => (
          <ListRow
            key={secret.secretId}
            title={secret.name}
            mono
            meta={`Updated ${formatTimestamp(secret.updatedAt)}`}
            selected={secret.secretId === selectedId}
            {...(onSelect ? { onSelect: () => onSelect(secret) } : {})}
            actions={
              <>
                {onDuplicate !== undefined && (
                  <IconButton
                    tooltip="Duplicate to another scope"
                    size="xs"
                    onClick={() => onDuplicate(secret)}
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                )}
                {onMove !== undefined && (
                  <IconButton
                    tooltip="Move to another workspace"
                    size="xs"
                    onClick={() => onMove(secret)}
                  >
                    <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                )}
                {!readOnly && (
                  <IconButton
                    tooltip={`Delete ${secret.name}`}
                    size="xs"
                    variant="error"
                    onClick={() => setDeleteTarget(secret)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                )}
              </>
            }
          />
        ))}
      </RowList>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete secret"
        message={
          deleteTarget
            ? `Are you sure you want to delete "${deleteTarget.name}"? This action cannot be undone.`
            : ""
        }
        confirmLabel={deleting ? "Deleting…" : "Delete"}
        intent="error"
      />
    </div>
  );
}
