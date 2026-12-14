import { useState, type ChangeEvent } from "react";
import { Eye, Upload } from "lucide-react";
import type { PostmanImportPreview } from "@shared/types/PostmanImportPreview";
import type { PostmanImportResult } from "@shared/types/PostmanImportResult";
import { Button } from "./atoms/Button";
import { Input } from "./atoms/Input";
import { ProjectOptions } from "./atoms/ProjectOptions";
import { Select } from "./atoms/Select";
import { Toggle } from "./atoms/Toggle";
import { Card } from "./molecules/Card";
import { Notice } from "./molecules/Notice";
import { Segmented } from "./molecules/Segmented";
import { useScopeContext } from "../hooks/useScopeContext";
import useSidebarStore from "../stores/SidebarStore";
import { apiweave } from "../utils/apiweaveClient";
import type { LoadedJsonFile, PostmanImportPanelProps } from "../types";

const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error(`Cannot read ${file.name}`));
    reader.readAsText(file);
  });
}

/** Reads a picked JSON file, or explains why it is not one. */
async function readJsonFile(file: File): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readText(file));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file.name} is not a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Postman Collection v2.1 → a new project, or the workflows and environment
 * added to an existing one. Picks the collection (and an optional Postman
 * environment), previews what the import creates without writing anything,
 * then imports. Secret values are never imported: the preview lists the
 * secrets to create instead.
 */
export function PostmanImportPanel({ projectId, onImported }: PostmanImportPanelProps) {
  const { workspaceId } = useScopeContext();
  const projects = useSidebarStore((s) => s.projects);
  const [createNewProject, setCreateNewProject] = useState(true);
  const [targetProjectId, setTargetProjectId] = useState(projectId ?? "");
  const [collection, setCollection] = useState<LoadedJsonFile | null>(null);
  const [environment, setEnvironment] = useState<LoadedJsonFile | null>(null);
  const [perRequest, setPerRequest] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [preview, setPreview] = useState<PostmanImportPreview | null>(null);
  const [result, setResult] = useState<PostmanImportResult | null>(null);
  const [importedToExisting, setImportedToExisting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick =
    (set: (file: LoadedJsonFile | null) => void) =>
    async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = event.target.files?.[0];
      setPreview(null);
      setResult(null);
      setError(null);
      if (!file) return set(null);
      try {
        set({ name: file.name, json: await readJsonFile(file) });
      } catch (readError: unknown) {
        set(null);
        setError(
          readError instanceof SyntaxError
            ? `${file.name} is not valid JSON`
            : errorText(readError, `Cannot read ${file.name}`),
        );
      }
    };

  const request = () => ({
    workspaceId: workspaceId ?? "",
    collection: collection?.json ?? {},
    ...(environment ? { environment: environment.json } : {}),
    mode: perRequest ? ("request" as const) : ("folder" as const),
    ...(createNewProject && projectName.trim()
      ? { projectName: projectName.trim() }
      : {}),
  });

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (!workspaceId || !collection) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (actionError: unknown) {
      setError(errorText(actionError, "Postman import failed"));
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = () =>
    run(async () => {
      const next = await apiweave.projects.previewPostman(request());
      setPreview(next);
      setProjectName((current) => current || next.projectName);
    });

  const handleImport = () =>
    run(async () => {
      const imported = await apiweave.projects.importPostman({
        ...request(),
        ...(!createNewProject ? { targetProjectId } : {}),
      });
      setResult(imported);
      setImportedToExisting(!createNewProject);
      onImported(imported.projectId);
    });

  return (
    <div className="space-y-4">
      <Input
        type="file"
        label="Postman collection (v2.1)"
        accept=".json"
        onChange={(event) => void pick(setCollection)(event)}
      />
      <Input
        type="file"
        label="Postman environment (optional)"
        accept=".json"
        onChange={(event) => void pick(setEnvironment)(event)}
      />
      <div className="space-y-2">
        <Segmented
          ariaLabel="Import target"
          value={createNewProject ? "new" : "existing"}
          onChange={(value) => setCreateNewProject(value === "new")}
          options={[
            { value: "new", label: "Create new project" },
            { value: "existing", label: "Import to existing project" },
          ]}
        />
        {createNewProject ? (
          <Input
            label="Project name"
            value={projectName}
            placeholder="Defaults to the collection name"
            onChange={(event) => setProjectName(event.target.value)}
          />
        ) : (
          <Select
            value={targetProjectId}
            onChange={(event) => setTargetProjectId(event.target.value)}
            aria-label="Target project"
          >
            <option value="">Select project…</option>
            <ProjectOptions projects={projects} />
          </Select>
        )}
      </div>
      <Toggle
        label="One workflow per request (instead of one per folder)"
        checked={perRequest}
        onChange={(event) => {
          setPerRequest(event.target.checked);
          setPreview(null);
        }}
      />

      {error && <Notice tone="error">{error}</Notice>}

      {preview && !result && <PostmanPreview preview={preview} />}

      {result && (
        <Card title="Imported">
          <p className="text-body text-text-primary">
            {importedToExisting
              ? `Added ${result.workflowCount} workflow(s) to the project`
              : `Created a project with ${result.workflowCount} workflow(s)`}
            {result.environmentCount > 0 ? " and its environment" : ""}.
          </p>
          {result.missingSecrets.length > 0 && (
            <p className="mt-2 text-body text-text-secondary">
              Create these secrets before running it:{" "}
              {result.missingSecrets.join(", ")}
            </p>
          )}
        </Card>
      )}

      <div className="flex gap-2">
        <Button
          variant="secondary"
          className="flex-1"
          icon={<Eye size={16} />}
          disabled={busy || !collection}
          onClick={() => void handlePreview()}
        >
          Preview
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          icon={<Upload size={16} />}
          disabled={
            busy ||
            !preview ||
            result !== null ||
            (!createNewProject && !targetProjectId)
          }
          onClick={() => void handleImport()}
        >
          {busy
            ? "Working…"
            : createNewProject
              ? "Import as new project"
              : "Import to project"}
        </Button>
      </div>
    </div>
  );
}

function PostmanPreview({ preview }: { readonly preview: PostmanImportPreview }) {
  return (
    <div className="space-y-3">
      <Card title={`${preview.workflows.length} workflow(s)`}>
        <ul className="space-y-1 text-body text-text-primary">
          {preview.workflows.map((workflow) => (
            <li key={workflow.name} className="flex justify-between gap-2">
              <span className="truncate">{workflow.name}</span>
              <span className="text-text-secondary">
                {workflow.requestCount} request(s)
              </span>
            </li>
          ))}
        </ul>
        {preview.environment && (
          <p className="mt-2 text-xs text-text-secondary">
            Environment "{preview.environment.name}" with{" "}
            {preview.environment.variableCount} variable(s)
          </p>
        )}
      </Card>
      {preview.requiredSecrets.length > 0 && (
        <Card title="Secrets to create">
          <p className="mb-2 text-xs text-text-secondary">
            Credential values are never imported. Create these secrets in the
            workspace with the values from Postman.
          </p>
          <ul className="space-y-1 text-body">
            {preview.requiredSecrets.map((secret) => (
              <li key={secret.name}>
                <code className="font-mono text-text-primary">
                  {secret.name}
                </code>{" "}
                <span className="text-text-secondary">
                  — {secret.usedBy}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {preview.warnings.length > 0 && (
        <Card title={`${preview.warnings.length} warning(s)`} collapsible>
          <ul className="list-disc space-y-1 pl-4 text-xs text-text-secondary">
            {preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export default PostmanImportPanel;
