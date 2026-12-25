import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Globe, Plus, Layers } from "lucide-react";
import { Badge } from "../components/atoms/Badge";
import { Button } from "../components/atoms/Button";
import { BackToWorkflowButton } from "../components/molecules/BackToWorkflowButton";
import { Card } from "../components/molecules/Card";
import { ConfirmDialog } from "../components/molecules/ConfirmDialog";
import { EmptyState } from "../components/molecules/EmptyState";
import { KeyValueList } from "../components/molecules/KeyValueList";
import { Notice } from "../components/molecules/Notice";
import { WorkspaceEnvironmentGroups } from "../components/organisms/WorkspaceEnvironmentGroups";
import { ItemTransferDialogs } from "../components/organisms/ItemTransferDialogs";
import { WorkspacePageFallback } from "../components/organisms/WorkspacePageFallback";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { EnvironmentForm } from "../components/organisms/EnvironmentForm";
import { apiweave } from "../utils/apiweaveClient";
import { assertUnchanged } from "../utils/assertUnchanged";
import { environmentFields } from "../utils/recordFields";
import { environmentMoveWarnings } from "../utils/workspaceMoveWarnings";
import { useWorkspace } from "../contexts/WorkspaceContext";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useAgentWriteRefresh from "../hooks/useAgentWriteRefresh";
import type {
  KeyValueItem,
  ScopedEnvironment,
  EnvironmentFormData,
  WorkspaceEnvironmentGroup,
  WorkspaceOption,
  Workflow,
} from "../types";

type ViewMode = "list" | "create" | "edit";

/**
 * Form data as the environments API takes it.
 *
 * Empty optional text becomes `null`, never `undefined`: the update is a patch
 * merged over the stored record, so an omitted key keeps the old value. Clearing
 * Swagger Doc URL or Description used to be a silent no-op unless you left a
 * space in the field — `" "` is truthy, and the repository normalizes it to null
 * on the way in.
 */
export function environmentWritePayload(data: EnvironmentFormData) {
  return {
    name: data.name,
    description: data.description.trim() || null,
    swaggerDocUrl: data.swaggerDocUrl.trim() || null,
    baseEnvironmentId: data.baseEnvironmentId,
    variables: data.variables,
  };
}

/** An environment plus the workspace it belongs to — the pair every action needs. */
interface EnvironmentTarget {
  readonly environment: ScopedEnvironment;
  readonly workspaceId: string;
}

export default function WorkspaceEnvironmentsPage() {
  const { currentWorkspace, isLoading: isWorkspaceLoading } = useWorkspace();

  const environments = useEnvironmentStore((s) => s.environments);
  const storeIsLoading = useEnvironmentStore((s) => s.isLoading);

  const [orgWorkspaces, setOrgWorkspaces] = useState<WorkspaceOption[]>([]);
  const [groups, setGroups] = useState<WorkspaceEnvironmentGroup[]>([]);

  const [selectedEnv, setSelectedEnv] = useState<ScopedEnvironment | null>(
    null,
  );
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<EnvironmentTarget | null>(
    null,
  );
  const [moving, setMoving] = useState<EnvironmentTarget | null>(null);
  const [moveWarnings, setMoveWarnings] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<ScopedEnvironment | null>(
    null,
  );

  const workspaceId = currentWorkspace?.workspaceId ?? "";

  // `?edit=<environmentId>` opens that environment's editor — the link a run
  // refused for missing environment variables offers. Consumed once, so
  // leaving the editor does not reopen it.
  const [searchParams, setSearchParams] = useSearchParams();
  const editId = searchParams.get("edit");
  useEffect(() => {
    if (editId === null || storeIsLoading) return;
    const target = environments.find((env) => env.environmentId === editId);
    if (target === undefined) return;
    setSelectedEnv(target);
    setViewMode("edit");
    setSearchParams(
      (params) => {
        params.delete("edit");
        return params;
      },
      { replace: true },
    );
  }, [editId, environments, storeIsLoading, setSearchParams]);

  /**
   * One group per workspace, fetched a workspace at a time.
   *
   * There is no list-every-environment read on purpose. `environments.list` is
   * workspace-scoped and authorized per workspace, which is exactly the boundary
   * this page is here to make visible; fanning out over the workspace list keeps
   * that boundary in the read path instead of adding an endpoint that steps
   * around it. Every call is local SQLite over IPC and a desktop install has a
   * handful of workspaces.
   */
  const refreshEnvironments = useCallback(async () => {
    if (!workspaceId) {
      if (!isWorkspaceLoading) setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // The store holds the ACTIVE workspace only — it is what the run-time
      // environment picker reads, and it must never see another workspace's
      // environments. The grouped view below is a separate, read-only fan-out.
      await useEnvironmentStore.getState().fetchEnvironments(workspaceId);

      const workspaces = await apiweave.workspaces.list();
      setOrgWorkspaces(
        workspaces.map((w) => ({
          workspaceId: w.workspaceId,
          name: w.name,
          slug: w.slug,
        })),
      );

      const loaded = await Promise.all(
        workspaces.map(async (workspace) => {
          const result = await apiweave.environments
            .list(workspace.workspaceId)
            .catch(() => ({ items: [] as ScopedEnvironment[] }));
          return {
            workspaceId: workspace.workspaceId,
            name: workspace.name,
            environments: [...result.items] as ScopedEnvironment[],
          };
        }),
      );
      // Active workspace first — it is the one the user can act on in full.
      setGroups(
        loaded.sort((a, b) =>
          a.workspaceId === workspaceId
            ? -1
            : b.workspaceId === workspaceId
              ? 1
              : a.name.localeCompare(b.name),
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load environments",
      );
    } finally {
      setLoading(false);
    }
  }, [workspaceId, isWorkspaceLoading]);

  useEffect(() => {
    void refreshEnvironments();
  }, [refreshEnvironments]);

  // The grouped view below is local state, so refreshing the environment store
  // does not reach it — this page has to re-run its own fan-out when an agent
  // writes an environment over MCP.
  useAgentWriteRefresh(["environments"], refreshEnvironments);

  // ---- CRUD Handlers ----

  async function handleCreateEnv(data: EnvironmentFormData) {
    if (!workspaceId) return;
    setSaving(true);
    try {
      await apiweave.environments.create({
        workspaceId,
        ...environmentWritePayload(data),
      });
      setViewMode("list");
      await refreshEnvironments();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create environment",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateEnv(data: EnvironmentFormData) {
    if (!selectedEnv || !workspaceId) return;
    setSaving(true);
    try {
      const { items } = await apiweave.environments.list(workspaceId);
      const current = items.find(
        (env) => env.environmentId === selectedEnv.environmentId,
      );
      assertUnchanged(
        "environment",
        environmentFields(selectedEnv),
        current && environmentFields(current),
      );
      await apiweave.environments.update(
        workspaceId,
        selectedEnv.environmentId,
        environmentWritePayload(data),
      );
      setViewMode("list");
      setSelectedEnv(null);
      await refreshEnvironments();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update environment",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEnv(env: ScopedEnvironment) {
    if (!workspaceId) return;
    if (env.isDefault) {
      setError("Cannot delete the default workspace environment");
      return;
    }
    try {
      await apiweave.environments.delete(workspaceId, env.environmentId);
      if (selectedEnv?.environmentId === env.environmentId) {
        setSelectedEnv(null);
        setViewMode("list");
      }
      await refreshEnvironments();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete environment",
      );
    }
  }

  async function handleConfirmDelete() {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (target === null) return;
    await handleDeleteEnv(target);
  }

  async function handleSetDefault(env: ScopedEnvironment) {
    if (!workspaceId) return;
    try {
      await apiweave.environments.setDefault(workspaceId, env.environmentId);
      await refreshEnvironments();
      toast.success(`"${env.name}" is now the default environment`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to set default environment",
      );
    }
  }

  async function handleDuplicateEnv(name: string, targetWorkspaceId: string) {
    if (!duplicating) return;
    try {
      const copy = await apiweave.environments.duplicate(
        duplicating.workspaceId,
        duplicating.environment.environmentId,
        targetWorkspaceId,
        name,
      );
      setDuplicating(null);
      await refreshEnvironments();
      toast.success(`Duplicated as "${copy.name}"`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to duplicate environment",
      );
    }
  }

  /**
   * Warnings are computed against the environment's OWN workspace, not the
   * active one — this page can move an environment that lives elsewhere, and
   * the references that get cleared are the ones in the workspace it leaves.
   */
  async function openMoveDialog(
    env: ScopedEnvironment,
    envWorkspaceId: string,
  ) {
    setMoving({ environment: env, workspaceId: envWorkspaceId });
    setMoveWarnings([]);
    const workflows = await apiweave.workflows
      .list(envWorkspaceId, true)
      .then((result) => result.items as Workflow[])
      .catch(() => [] as Workflow[]);
    const siblings =
      groups.find((group) => group.workspaceId === envWorkspaceId)
        ?.environments ?? [];
    setMoveWarnings(environmentMoveWarnings(env, workflows, siblings));
  }

  async function handleMoveEnv(targetWorkspaceId: string) {
    if (!moving) return;
    try {
      await apiweave.environments.moveToWorkspace(
        moving.workspaceId,
        moving.environment.environmentId,
        targetWorkspaceId,
      );
      if (selectedEnv?.environmentId === moving.environment.environmentId) {
        setSelectedEnv(null);
      }
      setMoving(null);
      await refreshEnvironments();
      toast.success(`Moved "${moving.environment.name}"`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to move environment",
      );
    }
  }

  function handleSelectEnv(env: ScopedEnvironment) {
    setSelectedEnv(env);
    setViewMode("list");
  }

  // ---- Render ----

  const header = (
    <PageTitle
      icon={<Globe className="h-5 w-5 text-text-secondary" aria-hidden="true" />}
      title="Environments"
      subtitle={
        currentWorkspace?.name ?? "Each environment belongs to one workspace"
      }
      {...(viewMode === "list" && workspaceId
        ? {
            actions: (
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setViewMode("create")}
              >
                New environment
              </Button>
            ),
          }
        : {})}
    />
  );

  // Not beside an open form: leaving the page would drop its draft unasked.
  const head = viewMode === "list" ? <BackToWorkflowButton /> : undefined;

  // An open form stays up through a reload: replacing it would lose its draft.
  if (
    isWorkspaceLoading ||
    ((loading || storeIsLoading) && viewMode === "list")
  ) {
    return <WorkspacePageFallback head={head} header={header} state="loading" />;
  }

  if (!workspaceId) {
    return <WorkspacePageFallback head={head} header={header} state="unavailable" />;
  }

  // By id: the record kept at the click is the old one after a branch switch.
  const shownEnv =
    groups
      .flatMap((group) => group.environments)
      .find((env) => env.environmentId === selectedEnv?.environmentId) ?? null;

  const detailItems: KeyValueItem[] =
    shownEnv === null
      ? []
      : [
          {
            label: "Workspace",
            value:
              orgWorkspaces.find(
                (w) => w.workspaceId === shownEnv.scopeId,
              )?.name ?? "Unknown workspace",
          },
          ...(shownEnv.description
            ? [{ label: "Description", value: shownEnv.description }]
            : []),
          {
            label: "Variables",
            value: <EnvironmentVariables variables={shownEnv.variables} />,
          },
          ...(shownEnv.baseEnvironmentId
            ? [
                {
                  label: "Base environment",
                  // The base lives in the selected environment's own
                  // workspace, which need not be the active one.
                  value:
                    (
                      groups.find(
                        (group) => group.workspaceId === shownEnv.scopeId,
                      )?.environments ?? []
                    ).find(
                      (env) =>
                        env.environmentId === shownEnv.baseEnvironmentId,
                    )?.name ?? shownEnv.baseEnvironmentId,
                },
              ]
            : []),
        ];

  return (
    <PageColumn head={head}>
      {header}

      {error && (
        <div className="mb-4">
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        </div>
      )}

      {/* Create mode */}
      {viewMode === "create" && (
        <EnvironmentForm
          workspaceId={workspaceId}
          onSubmit={handleCreateEnv}
          onCancel={() => setViewMode("list")}
          submitting={saving}
          availableEnvironments={environments}
        />
      )}

      {/* Edit mode */}
      {viewMode === "edit" && selectedEnv && (
        <EnvironmentForm
          workspaceId={workspaceId}
          environment={selectedEnv}
          onSubmit={handleUpdateEnv}
          onCancel={() => setViewMode("list")}
          submitting={saving}
          availableEnvironments={environments}
        />
      )}

      {/* List mode */}
      {viewMode === "list" && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* Left: environments grouped by the workspace that owns them */}
          <WorkspaceEnvironmentGroups
            groups={groups}
            activeWorkspaceId={workspaceId}
            selectedId={selectedEnv?.environmentId}
            onSelect={handleSelectEnv}
            onCreate={() => setViewMode("create")}
            onEdit={(env) => {
              setSelectedEnv(env);
              setViewMode("edit");
            }}
            onDelete={setDeleteTarget}
            onSetDefault={(env) => void handleSetDefault(env)}
            onDuplicate={(env, envWorkspaceId) =>
              setDuplicating({
                environment: env,
                workspaceId: envWorkspaceId,
              })
            }
            onMove={(env, envWorkspaceId) =>
              void openMoveDialog(env, envWorkspaceId)
            }
          />

          {/* Right: the selected environment's details */}
          <div className="lg:sticky lg:top-6 lg:self-start">
            {shownEnv === null ? (
              <Card>
                <EmptyState
                  icon={
                    <Layers
                      className="h-8 w-8 text-text-muted"
                      strokeWidth={1.5}
                    />
                  }
                  title="Select an environment"
                  description="Choose an environment from the list to view details."
                />
              </Card>
            ) : (
              <Card title={shownEnv.name} flush>
                <KeyValueList layout="stacked" items={detailItems} />
              </Card>
            )}
          </div>
        </div>
      )}

      <ItemTransferDialogs
        kind="environment"
        nameOf={(target) => target.environment.name}
        duplicating={duplicating}
        moving={moving}
        moveWarnings={moveWarnings}
        onDuplicate={handleDuplicateEnv}
        onMove={handleMoveEnv}
        onCloseDuplicate={() => setDuplicating(null)}
        onCloseMove={() => setMoving(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title={`Delete ${deleteTarget?.name ?? ""}?`}
        message="Workflows that select it fall back to no environment. This cannot be undone."
        confirmLabel="Delete"
        intent="error"
      />
    </PageColumn>
  );
}

/** The variable count plus the first five names, as mono chips. */
function EnvironmentVariables({
  variables,
}: {
  readonly variables: Record<string, string>;
}) {
  const keys = Object.keys(variables);
  return (
    <span className="flex flex-col gap-1.5">
      <span>
        {keys.length} variable{keys.length === 1 ? "" : "s"}
      </span>
      {keys.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {keys.slice(0, 5).map((key) => (
            <Badge
              key={key}
              variant="secondary"
              size="xs"
              className="font-mono"
            >
              {key}
            </Badge>
          ))}
        </span>
      )}
    </span>
  );
}
