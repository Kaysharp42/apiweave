import { initialWorkflowGraph } from "@shared/graph/initial_workflow_graph";
import { useState, useRef, useEffect, type ChangeEvent } from "react";
import useSidebarStore from "../stores/SidebarStore";
import useCanvasSettingsStore from "../stores/CanvasSettingsStore";
import {
  Download,
  Upload,
  AlertCircle,
  CheckCircle,
  Info,
  FileText,
  Package,
  Network,
  Lock,
  Target,
  Terminal,
} from "lucide-react";
import { Button } from "./atoms/Button";
import { Select } from "./atoms/Select";
import { Card } from "./molecules/Card";
import { Modal } from "./molecules/Modal";
import { ImportMessageNotice } from "./molecules/ImportMessageNotice";
import { Notice } from "./molecules/Notice";
import { PanelTabs } from "./molecules/PanelTabs";
import { CheckboxOption } from "./molecules/CheckboxOption";
import { FileDropZone } from "./molecules/FileDropZone";
import { PasteJsonField } from "./molecules/PasteJsonField";
import { ProjectFileImportTab } from "./molecules/ProjectFileImportTab";
import { ProjectImportTargetSelect } from "./molecules/ProjectImportTargetSelect";
import { Segmented } from "./molecules/Segmented";
import type { ImportMessage, ProjectFileImportKind, TabItem } from "../types";
import { Input } from "./atoms/Input";
import { ProjectOptions } from "./atoms/ProjectOptions";
import { TextArea } from "./atoms/TextArea";
import { useScopeContext } from "../hooks/useScopeContext";
import { apiweave } from "../utils/apiweaveClient";
import { downloadTextFile } from "../utils/downloadFile";
import { isWorkflowBoundaryNode } from "@shared/graph/boundaries";
import { PostmanImportPanel } from "./PostmanImportPanel";
import { ImportOwnValues } from "./molecules/ImportOwnValues";
import { useOwnValues } from "../hooks/useOwnValues";
import type { ImportReference } from "@shared/types/ImportReference";
import type { Workflow } from "../types/Workflow";
import type { ProjectImportDryRunResult } from "../types/ProjectImportDryRunResult";

const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

interface ImportResult {
  workflowCount: number;
  environmentCount: number;
  projectId: string;
  missingSecrets: string[];
  warnings: string[];
}

interface CollectionExportImportProps {
  projectId?: string;
  projectName?: string;
  isOpen: boolean;
  onClose: () => void;
  mode?:
    | "export"
    | "import-collection"
    | "import-workflows"
    | "import-har"
    | "import-openapi"
    | "import-curl"
    | "import-postman";
  onImportSuccess?: (projectId: string) => void;
}

type TabId =
  | "export"
  | "import-collection"
  | "import-workflows"
  | "import-har"
  | "import-openapi"
  | "import-curl"
  | "import-postman";

const TAB_DEFS: Record<
  TabId,
  Required<Pick<TabItem, "icon" | "label">> & {
    title: (projectName: string | undefined) => string;
  }
> = {
  export: {
    icon: Download,
    label: "Export project",
    title: (projectName) => `Export project: ${projectName ?? ""}`,
  },
  "import-collection": {
    icon: Upload,
    label: "Import project",
    title: () => "Import project",
  },
  "import-workflows": {
    icon: FileText,
    label: "Import workflows",
    title: () => "Import workflow to project",
  },
  "import-har": {
    icon: Upload,
    label: "HAR file",
    title: () => "Import HAR file to project",
  },
  "import-openapi": {
    icon: Upload,
    label: "OpenAPI",
    title: () => "Import OpenAPI to project",
  },
  "import-curl": {
    icon: Terminal,
    label: "cURL",
    title: () => "Import cURL to project",
  },
  "import-postman": {
    icon: Upload,
    label: "Postman",
    title: () => "Import Postman collection",
  },
};

const TABS: TabItem[] = Object.entries(TAB_DEFS).map(
  ([key, { icon, label }]) => ({ key, icon, label }),
);

/** The three tabs whose body is the shared project file import panel. */
const FILE_IMPORT_KINDS: Partial<Record<TabId, ProjectFileImportKind>> = {
  "import-workflows": "workflow",
  "import-har": "har",
  "import-openapi": "openapi",
};

export function CollectionExportImport({
  projectId,
  projectName,
  isOpen,
  onClose,
  mode = "export",
  onImportSuccess = () => {},
}: CollectionExportImportProps) {
  const { workspaceId } = useScopeContext();
  const [selectedTab, setActiveTab] = useState<TabId | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [message, setMessage] = useState<ImportMessage | null>(null);
  const [uploadedFile, setUploadedFile] = useState<string | null>(null);
  const [pastedJson, setPastedJson] = useState<string>("");
  const [validation, setValidation] =
    useState<ProjectImportDryRunResult | null>(null);
  const [includeEnvironments, setIncludeEnvironments] = useState<boolean>(true);
  const modalContentRef = useRef<HTMLDivElement>(null);
  const [createNewProject, setCreateNewProject] = useState<boolean>(true);
  const [newProjectName, setNewProjectName] = useState<string>("");
  // Source projects from the SidebarStore — the same workspace-scoped list
  // that renders the sidebar. The modal's own fetch used a different
  // workspaceId source (useScopeContext) and could come back empty.
  // No filtering: the current project is a valid import target.
  const projects = useSidebarStore((s) => s.projects);
  const [selectedTargetProject, setSelectedTargetProject] = useState<
    string | null
  >(null);
  const [sanitize, setSanitize] = useState<boolean>(true);

  const activeTab = selectedTab ?? mode;
  const fileImportKind = FILE_IMPORT_KINDS[activeTab];

  // Refresh the shared project list whenever the modal opens, via the store's
  // activeWorkspaceId-scoped fetch — the same path that loads the sidebar.
  // When opened from a specific project, pre-select it as the import target.
  useEffect(() => {
    if (!isOpen) return;
    void useSidebarStore.getState().fetchProjects();
    if (projectId) setSelectedTargetProject(projectId);
  }, [isOpen, projectId]);

  const fail = (title: string, text: string): void => {
    setMessage({ type: "error", title, text });
  };

  /** Runs one action behind the loading flag, reporting a throw as `failTitle`. */
  const runAction = async (
    failTitle: string,
    fallback: string,
    action: () => Promise<void>,
    scrollOnError = false,
  ): Promise<void> => {
    setIsLoading(true);
    setMessage(null);
    try {
      await action();
    } catch (error: unknown) {
      fail(failTitle, errorText(error, fallback));
      if (scrollOnError) scrollModalToTop(modalContentRef.current);
    } finally {
      setIsLoading(false);
    }
  };

  /** `runAction` for an action that needs the workspace scope. */
  const runWorkspaceAction = async (
    guardTitle: string,
    failTitle: string,
    fallback: string,
    action: (workspaceId: string) => Promise<void>,
    scrollOnError = false,
  ): Promise<void> => {
    if (!workspaceId) {
      fail(guardTitle, "Workspace scope is not ready");
      return;
    }
    await runAction(
      failTitle,
      fallback,
      () => action(workspaceId),
      scrollOnError,
    );
  };

  /** `runWorkspaceAction` for an import into the project picked in the tab. */
  const runTargetImport = (
    failTitle: string,
    fallback: string,
    action: (workspaceId: string, targetProjectId: string) => Promise<void>,
  ): Promise<void> =>
    runWorkspaceAction("Import error", failTitle, fallback, async (id) => {
      if (!selectedTargetProject) {
        fail("Import error", "Please select a project first");
        return;
      }
      await action(id, selectedTargetProject);
    });

  /** What a finished import leaves behind: the message, a cleared form, a closed dialog. */
  const finishImport = (
    text: string,
    refresh: () => void,
    close: () => void = onClose,
  ): void => {
    setMessage({ type: "success", title: "Import successful", text });
    setPastedJson("");
    setValidation(null);
    refresh();
    setTimeout(close, 2000);
  };

  const handleExport = async (): Promise<void> => {
    if (!workspaceId || !projectId) {
      fail("Export error", "Workspace or project scope is not ready");
      return;
    }
    await runAction("Export failed", "Failed to export project", async () => {
      const bundle = await apiweave.projects.export(
        workspaceId,
        projectId,
        includeEnvironments,
      );

      downloadTextFile(
        `${(projectName ?? "project").replace(/\s+/g, "_")}.aweproject`,
        JSON.stringify(bundle, null, 2),
        "application/json",
      );

      setMessage({
        type: "success",
        title: "Export successful",
        text: `Project "${projectName}" exported successfully.`,
      });
    });
  };

  const bundleContent = pastedJson || uploadedFile;
  const own = useOwnValues(`${sanitize}\n${bundleContent}`);

  const handleValidateCollectionImport = async (): Promise<void> => {
    await runWorkspaceAction(
      "Validation error",
      "Validation failed",
      "Failed to validate bundle",
      async (workspaceId) => {
        if (!bundleContent) {
          fail("Validation error", "Please upload or paste a project bundle");
          return;
        }
        const result: ProjectImportDryRunResult =
          await apiweave.projects.dryRun(
            workspaceId,
            JSON.parse(bundleContent) as Record<string, unknown>,
          );
        setValidation(result);
        if (!result.valid) fail("Validation failed", result.errors.join(", "));
      },
    );
  };

  const handleImportCollection = async (): Promise<void> => {
    await runWorkspaceAction(
      "Import error",
      "Import failed",
      "Failed to import project",
      async (workspaceId) => {
        if (!bundleContent) {
          fail("Import error", "Please upload or paste a project bundle");
          return;
        }
        const bundleData = JSON.parse(bundleContent) as Record<string, unknown>;

        const validationResult: ProjectImportDryRunResult =
          await apiweave.projects.dryRun(workspaceId, bundleData);
        setValidation(validationResult);
        if (!validationResult.valid) {
          fail("Validation failed", validationResult.errors.join(", "));
          scrollModalToTop(modalContentRef.current);
          return;
        }

        const bundleName = (
          bundleData.project as Record<string, unknown> | undefined
        )?.name;
        const projectName =
          newProjectName.trim() ||
          (typeof bundleName === "string" ? bundleName.trim() : "");
        const result = (await apiweave.projects.import(
          workspaceId,
          bundleData,
          {
            ...(!createNewProject && selectedTargetProject
              ? { targetProjectId: selectedTargetProject }
              : {}),
            ...(createNewProject && projectName ? { projectName } : {}),
          },
        )) as ImportResult;

        setUploadedFile(null);
        setNewProjectName("");
        finishImport(
          `Imported ${result.workflowCount} workflow(s) into project.`,
          () => useSidebarStore.getState().signalProjectsRefresh(),
          () => {
            onImportSuccess(result.projectId);
            onClose();
          },
        );
      },
      true,
    );
  };

  const handleImportWorkflowToCollection = async (): Promise<void> => {
    await runTargetImport(
      "Import failed",
      "Failed to import workflow",
      async (workspaceId, selectedTargetProject) => {
        if (!bundleContent) {
          fail("Import error", "Please upload or paste workflow data");
          return;
        }
        const bundleData = JSON.parse(bundleContent) as Record<string, unknown>;
        const detectedType = detectImportType(bundleData);

        if (detectedType === "workflow") {
          await apiweave.workflows.import({
            workspaceId,
            bundle: bundleData,
            collectionId: selectedTargetProject,
          });
          setUploadedFile(null);
          setSelectedTargetProject(null);
          finishImport("Workflow imported and assigned to project.", () =>
            useSidebarStore.getState().signalWorkflowsRefresh(),
          );
          return;
        }

        const parseResult = (
          detectedType === "openapi"
            ? await apiweave.workflows.importOpenapi({
                workspaceId,
                spec: bundleContent,
                sanitize,
                ...(own.keep?.length ? { keep: own.keep } : {}),
              })
            : await apiweave.workflows.importHar({
                workspaceId,
                data: bundleData,
                sanitize,
                ...(own.keep?.length ? { keep: own.keep } : {}),
              })
        ) as {
          nodes?: Workflow["nodeTemplates"];
          references?: ImportReference[];
        };
        // Ask first: the next click imports with what was ticked.
        if (own.keep === undefined && parseResult.references?.length) {
          own.found(parseResult.references);
          return;
        }
        // The parse answers a workflow-shaped graph; Start and End are not
        // requests and do not belong in the palette's template list.
        const nodeTemplates = (parseResult.nodes ?? []).filter(
          (node) => !isWorkflowBoundaryNode(node),
        );

        await apiweave.workflows.create({
          workspaceId,
          collectionId: selectedTargetProject,
          name:
            detectedType === "openapi"
              ? `Imported OpenAPI - ${new Date().toLocaleString()}`
              : `Imported HAR - ${new Date().toLocaleString()}`,
          ...initialWorkflowGraph(),
          canvasLayout: useCanvasSettingsStore.getState().defaultLayout,
          nodeTemplates,
          variables: {},
          tags: ["imported"],
        });
        own.reset();
        setUploadedFile(null);
        setSelectedTargetProject(null);
        finishImport(
          `Workflow created in project with ${nodeTemplates.length} imported templates.`,
          () => useSidebarStore.getState().signalWorkflowsRefresh(),
        );
      },
    );
  };

  const handleImportCurlToCollection = async (): Promise<void> => {
    await runTargetImport(
      "Import error",
      "Failed to import cURL command",
      async (workspaceId, selectedTargetProject) => {
        if (!pastedJson.trim()) {
          fail("Import error", "Please enter a cURL command");
          return;
        }

        await apiweave.workflows.importCurl({
          workspaceId,
          curlCommand: pastedJson,
          sanitize,
          collectionId: selectedTargetProject,
        });

        setSelectedTargetProject(null);
        finishImport("cURL command imported and assigned to project.", () =>
          useSidebarStore.getState().signalProjectsRefresh(),
        );
      },
    );
  };

  const handleFileSelect = (file: File): void => {
    const reader = new FileReader();
    reader.onload = (e: ProgressEvent<FileReader>) => {
      if (e.target?.result) {
        const contents = e.target.result as string;
        setUploadedFile(contents);
        setPastedJson("");
        setValidation(null);
        setNewProjectName(
          (current) => current || projectNameFromBundle(contents),
        );
      }
    };
    reader.readAsText(file);
  };

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={TAB_DEFS[activeTab].title(projectName)}
      size="lg"
    >
      <PanelTabs
        tabs={TABS}
        activeTab={activeTab}
        onTabChange={(key) => {
          setActiveTab(key as TabId);
          setMessage(null);
          setValidation(null);
        }}
      />
      <div
        ref={modalContentRef}
        id={`panel-tab-${activeTab}`}
        role="tabpanel"
        className="p-6"
      >
        <ImportMessageNotice message={message} />

        {/* Export Tab */}
        {activeTab === "export" && (
          <div className="space-y-4">
            <Notice tone="info">
              Export this project with all workflows and environments
            </Notice>

            <div className="space-y-2">
              <CheckboxOption
                label="Include environments"
                checked={includeEnvironments}
                onChange={setIncludeEnvironments}
                variant="plain"
              />
            </div>

            <Button
              onClick={handleExport}
              disabled={isLoading}
              fullWidth
              icon={<Download size={18} />}
            >
              {isLoading ? "Exporting…" : "Download project bundle"}
            </Button>
          </div>
        )}

        {activeTab === "import-collection" && (
          <div className="space-y-4">
            {/* Upload */}
            <FileDropZone
              title="Drag & drop project bundle"
              hint="or click to browse"
              hintClassName="text-body text-text-secondary"
              accept=".aweproject,.json"
              inputAriaLabel="Project bundle file upload"
              onFileSelect={handleFileSelect}
            />

            {uploadedFile && (
              <Notice tone="success" live>
                File loaded successfully
              </Notice>
            )}

            {/* Paste JSON */}
            <PasteJsonField
              id="collection-export-paste-json"
              label="Or paste JSON:"
              value={pastedJson}
              placeholder="Paste project JSON here…"
              className="w-full h-32 resize-none"
              rows={6}
              onChange={(value) => {
                setPastedJson(value);
                setUploadedFile(null);
                setValidation(null);
              }}
            />

            {/* Validation */}
            {validation && (
              <Card title="Validation results" headingLevel={3}>
                <div className="space-y-2">
                  {validation.valid ? (
                    <p className="text-status-success text-body flex items-center gap-2">
                      <CheckCircle size={16} /> Valid project bundle
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {validation.errors.map((err: string) => (
                        <p
                          key={err}
                          className="text-status-error text-body flex items-center gap-2"
                        >
                          <AlertCircle size={14} /> {err}
                        </p>
                      ))}
                    </div>
                  )}

                  {validation.warnings && validation.warnings.length > 0 && (
                    <div className="space-y-1">
                      {validation.warnings.map((warn: string) => (
                        <p
                          key={warn}
                          className="text-status-warning text-body flex items-center gap-2"
                        >
                          <Info size={14} /> {warn}
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 mt-3 text-xs text-text-secondary">
                    <p className="flex items-center gap-1">
                      <Package className="w-3 h-3" /> Workflows:{" "}
                      {validation.stats?.workflows || 0}
                    </p>
                    <p className="flex items-center gap-1">
                      <Network className="w-3 h-3" /> Environments:{" "}
                      {validation.stats?.environments || 0}
                    </p>
                    <p className="flex items-center gap-1">
                      <Lock className="w-3 h-3" /> Secrets:{" "}
                      {validation.stats?.secretReferences || 0}
                    </p>
                    <p className="flex items-center gap-1">
                      <Target className="w-3 h-3" /> Missing secrets:{" "}
                      {validation.stats?.missingSecrets || 0}
                    </p>
                  </div>
                </div>
              </Card>
            )}

            {/* Import options */}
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

              {createNewProject && (
                <Input
                  type="text"
                  value={newProjectName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setNewProjectName(e.target.value)
                  }
                  placeholder="Project name…"
                  aria-label="New project name"
                />
              )}

              {!createNewProject && (
                <Select
                  value={selectedTargetProject || ""}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                    setSelectedTargetProject(e.target.value)
                  }
                  aria-label="Target project"
                >
                  <option value="">Select project…</option>
                  <ProjectOptions projects={projects} />
                </Select>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex gap-2">
              <Button
                onClick={handleValidateCollectionImport}
                disabled={isLoading || (!uploadedFile && !pastedJson)}
                variant="secondary"
                className="flex-1"
              >
                Validate
              </Button>
              <Button
                onClick={handleImportCollection}
                disabled={
                  isLoading ||
                  (!uploadedFile && !pastedJson) ||
                  (!createNewProject && !selectedTargetProject)
                }
                variant="primary"
                icon={<Upload size={18} />}
                className="flex-1"
              >
                {isLoading ? "Importing…" : "Import project"}
              </Button>
            </div>
          </div>
        )}

        {fileImportKind && (
          <ProjectFileImportTab
            kind={fileImportKind}
            projects={projects}
            selectedProjectId={selectedTargetProject}
            onSelectProject={setSelectedTargetProject}
            sanitize={sanitize}
            onSanitizeChange={setSanitize}
            hasFile={!!uploadedFile}
            isLoading={isLoading}
            onFileSelect={handleFileSelect}
            onImport={handleImportWorkflowToCollection}
            question={<ImportOwnValues values={own} />}
          />
        )}

        {activeTab === "import-postman" && (
          <PostmanImportPanel
            projectId={projectId}
            onImported={() =>
              useSidebarStore.getState().signalProjectsRefresh()
            }
          />
        )}

        {/* Import cURL Tab */}
        {activeTab === "import-curl" && (
          <div className="space-y-4">
            <Notice tone="info">
              Import cURL commands to create API test workflows in this project
            </Notice>

            <ProjectImportTargetSelect
              id="collection-curl-select"
              value={selectedTargetProject}
              onChange={setSelectedTargetProject}
              projects={projects}
            />

            {/* cURL Input */}
            <div className="space-y-2">
              <label
                htmlFor="collection-curl-commands"
                className="block text-body font-medium text-text-primary"
              >
                cURL command(s)
              </label>
              <TextArea
                id="collection-curl-commands"
                value={pastedJson}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                  setPastedJson(e.target.value)
                }
                placeholder="Paste your cURL command here (single or multiple commands separated by &&)"
                className="font-mono text-body"
                rows={6}
              />
            </div>

            {/* Options */}
            <div className="space-y-2">
              <CheckboxOption
                label="Sanitize sensitive headers"
                checked={sanitize}
                onChange={setSanitize}
                variant="plain"
              />
            </div>

            {/* Action button */}
            <Button
              onClick={handleImportCurlToCollection}
              disabled={
                isLoading || !pastedJson.trim() || !selectedTargetProject
              }
              fullWidth
              variant="primary"
              icon={<Upload size={18} />}
              title={!selectedTargetProject ? "Please select a project" : ""}
            >
              {isLoading ? "Importing…" : "Import to project"}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** What a bundle dropped on the workflow tabs is, judged by its shape. */
function detectImportType(
  bundleData: Record<string, unknown>,
): "workflow" | "openapi" | "har" {
  if (bundleData.swagger || bundleData.openapi) return "openapi";
  if ((bundleData.log as Record<string, unknown> | undefined)?.entries) {
    return "har";
  }
  return "workflow";
}

function projectNameFromBundle(contents: string): string {
  try {
    const parsed = JSON.parse(contents) as {
      readonly project?: { readonly name?: unknown };
    };
    return typeof parsed.project?.name === "string" ? parsed.project.name : "";
  } catch {
    return "";
  }
}

/** Brings the message at the top of the tab panel into view. */
function scrollModalToTop(element: HTMLDivElement | null): void {
  // jsdom implements no scrollIntoView.
  if (typeof element?.scrollIntoView !== "function") return;
  element.scrollIntoView({ block: "start", behavior: "smooth" });
}

export default CollectionExportImport;
