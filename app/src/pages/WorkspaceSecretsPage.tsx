import { useState, useEffect } from "react";
import { toast } from "sonner";
import { KeyRound, Layers, Plus } from "lucide-react";
import { Button } from "../components/atoms/Button";
import { Card } from "../components/molecules/Card";
import { EmptyState } from "../components/molecules/EmptyState";
import { Notice } from "../components/molecules/Notice";
import { Modal } from "../components/molecules/Modal";
import { Spinner } from "../components/atoms/Spinner";
import { SecretForm } from "../components/SecretForm";
import { SecretDetailsCard } from "../components/organisms/SecretDetailsCard";
import { WorkspaceSecretGroups } from "../components/organisms/WorkspaceSecretGroups";
import { DuplicateItemDialog } from "../components/organisms/DuplicateItemDialog";
import { MoveToWorkspaceDialog } from "../components/organisms/MoveToWorkspaceDialog";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { apiweave } from "../utils/apiweaveClient";
import type { SecretTarget, WorkspaceOption } from "../types";

/** The workspace scope of `workspaceId` — the destination every action here targets. */
const workspaceScope = (workspaceId: string, name?: string) => ({
  workspaceId,
  scopeType: "workspace" as const,
  scopeId: workspaceId,
  ...(name ? { name } : {}),
});

/**
 * The move warnings for a workspace-scoped secret, phrased for the user: the
 * value leaves the workspace, and requests there go out with the placeholder
 * unresolved. The mirror of `environmentMoveWarnings` on the environments page.
 */
const secretMoveWarnings = (secretName: string): readonly string[] => [
  "The encrypted value moves with it — it stops resolving in the workspace it leaves.",
  "Any request there referencing {{secrets." +
    secretName +
    "}} will go out with the placeholder unresolved.",
];

/**
 * The workspace list that drives the groups, active workspace first — it is the
 * one the user can act on in full.
 *
 * Each group fetches its own secrets, so there is no list-every-secret read to
 * add and every list call stays authorized against the workspace that owns the
 * scope it names; this hook only supplies the group headings.
 */
function useWorkspaceOptions(activeWorkspaceId: string): WorkspaceOption[] {
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    void apiweave.workspaces
      .list()
      .then((all) => {
        if (cancelled) return;
        setWorkspaces(
          all
            .map((w) => ({
              workspaceId: w.workspaceId,
              name: w.name,
              slug: w.slug,
            }))
            .sort((a, b) =>
              a.workspaceId === activeWorkspaceId
                ? -1
                : b.workspaceId === activeWorkspaceId
                  ? 1
                  : a.name.localeCompare(b.name),
            ),
        );
      })
      .catch(() => {
        if (!cancelled) setWorkspaces([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId]);
  return workspaces;
}

// fallow-ignore-next-line complexity -- the page is the coordinator: it wires the workspace groups, the add-secret modal, the duplicate and move dialogs and the details card to one refresh and one error strip, and every remaining branch is one of those dialog/action states. The lists themselves live in WorkspaceSecretGroups and ScopedSecretList, the details card in SecretDetailsCard
export function WorkspaceSecretsPage() {
  const { currentWorkspace, isLoading: isWorkspaceLoading } = useWorkspace();
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedSecret, setSelectedSecret] = useState<SecretTarget | null>(
    null,
  );

  const scopeType = "workspace" as const;
  const scopeId = currentWorkspace?.workspaceId ?? "";
  const workspaces = useWorkspaceOptions(scopeId);

  const [duplicating, setDuplicating] = useState<SecretTarget | null>(null);
  const [moving, setMoving] = useState<SecretTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey((k) => k + 1);

  const handleSecretCreated = () => {
    setShowAddForm(false);
    setSelectedSecret(null);
    refresh();
  };

  const handleChanged = () => {
    setSelectedSecret(null);
    refresh();
  };

  async function handleDuplicate(name: string, targetWorkspaceId: string) {
    if (!duplicating) return;
    try {
      await apiweave.secrets.duplicate(
        duplicating.workspaceId,
        "workspace",
        duplicating.workspaceId,
        duplicating.secret.name,
        workspaceScope(targetWorkspaceId, name),
      );
      setDuplicating(null);
      refresh();
      toast.success(`Duplicated as "${name}"`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to duplicate secret",
      );
    }
  }

  async function handleMove(targetWorkspaceId: string) {
    if (!moving) return;
    try {
      await apiweave.secrets.moveToScope(
        moving.workspaceId,
        "workspace",
        moving.workspaceId,
        moving.secret.name,
        workspaceScope(targetWorkspaceId),
      );
      if (selectedSecret?.secret.secretId === moving.secret.secretId) {
        setSelectedSecret(null);
      }
      setMoving(null);
      refresh();
      toast.success(`Moved "${moving.secret.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to move secret");
    }
  }

  const header = (
    <PageTitle
      icon={
        <KeyRound className="h-5 w-5 text-text-secondary" aria-hidden="true" />
      }
      title="Secrets"
      subtitle={currentWorkspace?.name ?? "Each secret belongs to one workspace"}
      {...(scopeId
        ? {
            actions: (
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setShowAddForm(true)}
              >
                Add secret
              </Button>
            ),
          }
        : {})}
    />
  );

  if (isWorkspaceLoading) {
    return (
      <PageColumn>
        {header}
        <div className="flex justify-center p-6">
          <Spinner size="lg" />
        </div>
      </PageColumn>
    );
  }

  if (!scopeId) {
    return (
      <PageColumn>
        {header}
        <EmptyState
          icon={
            <Layers className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
          }
          title="Workspace unavailable"
          description="This workspace could not be resolved. It may not exist, or you may not have access to it."
        />
      </PageColumn>
    );
  }

  const secret = selectedSecret?.secret ?? null;

  return (
    <PageColumn>
      {header}

      {error && (
        <div className="mb-4">
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        </div>
      )}

      <Modal
        isOpen={showAddForm}
        onClose={() => setShowAddForm(false)}
        title="Add workspace secret"
        size="sm"
      >
        <div className="p-5">
          <SecretForm
            scopeType={scopeType}
            scopeId={scopeId}
            onCreated={handleSecretCreated}
          />
        </div>
      </Modal>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <WorkspaceSecretGroups
          workspaces={workspaces}
          activeWorkspaceId={scopeId}
          refreshKey={refreshKey}
          selectedId={secret?.secretId}
          onSelect={(picked, workspaceId) =>
            setSelectedSecret({ secret: picked, workspaceId })
          }
          onChanged={handleChanged}
          onDuplicate={setDuplicating}
          onMove={setMoving}
        />

        <div className="lg:sticky lg:top-6 lg:self-start">
          {selectedSecret === null || secret === null ? (
            <Card>
              <EmptyState
                icon={
                  <KeyRound
                    className="h-8 w-8 text-text-muted"
                    strokeWidth={1.5}
                  />
                }
                title="Select a secret"
                description="Choose a secret from the list to view details."
              />
            </Card>
          ) : (
            <SecretDetailsCard
              secret={secret}
              workspaceName={
                workspaces.find(
                  (w) => w.workspaceId === selectedSecret.workspaceId,
                )?.name ?? "Unknown workspace"
              }
            />
          )}
        </div>
      </div>

      <DuplicateItemDialog
        open={duplicating !== null}
        kind="secret"
        sourceName={duplicating?.secret.name ?? ""}
        sourceWorkspaceId={duplicating?.workspaceId ?? ""}
        onClose={() => setDuplicating(null)}
        onConfirm={handleDuplicate}
      />

      <MoveToWorkspaceDialog
        open={moving !== null}
        itemKind="secret"
        itemName={moving?.secret.name ?? ""}
        currentWorkspaceId={moving?.workspaceId ?? ""}
        warnings={secretMoveWarnings(moving?.secret.name ?? "NAME")}
        onClose={() => setMoving(null)}
        onConfirm={handleMove}
      />
    </PageColumn>
  );
}
