import { useState } from "react";
import { Upload, Terminal } from "lucide-react";
import { usePalette } from "../contexts/PaletteContext";
import { Button } from "./atoms/Button";
import { Modal } from "./molecules/Modal";
import { PanelTabs } from "./molecules/PanelTabs";
import type { ImportMessage, NodeImportSource, TabItem } from "../types";
import { TextArea } from "./atoms/TextArea";
import { CheckboxOption } from "./molecules/CheckboxOption";
import { FileDropZone } from "./molecules/FileDropZone";
import { FormField } from "./molecules/FormField";
import { ImportMessageNotice } from "./molecules/ImportMessageNotice";
import { Notice } from "./molecules/Notice";
import { apiweave } from "../utils/apiweaveClient";
import { ImportOwnValues } from "./molecules/ImportOwnValues";
import { useOwnValues } from "../hooks/useOwnValues";
import type { ImportReference } from "@shared/types/ImportReference";
import { useScopeContext } from "../hooks/useScopeContext";
import { isWorkflowBoundaryNode } from "@shared/graph/boundaries";
import { getLogger } from "../utils/logger";
import type { JsonValue } from "@shared/types/JsonValue";
import type { Workflow } from "@shared/types/Workflow";

const importPanelLog = getLogger("ImportToNodesPanel");

interface NodeConfig {
  url?: string;
  method?: string;
  headers?: string;
  body?: string;
  queryParams?: string;
  pathVariables?: string;
  cookies?: string;
  timeout?: number;
  openapiMeta?: unknown | null;
  responseSchemas?: Record<string, JsonValue>;
}

interface Node {
  type?: string;
  label?: string;
  config?: NodeConfig;
}

interface PaletteItem {
  label: string;
  url: string;
  method: string;
  headers: string;
  body: string;
  queryParams: string;
  pathVariables: string;
  cookies: string;
  timeout: number;
  openapiMeta: unknown | null;
  responseSchemas?: Record<string, JsonValue>;
}

interface ImportedGroupPayload {
  title: string;
  id: string;
  items: PaletteItem[];
}

interface ImportToNodesPanelProps {
  isOpen: boolean;
  onClose: () => void;
  workflowId: string;
  /** The workflow as the template write left it, revision included. */
  onTemplatesSaved: (workflow: Workflow) => void;
}

type ActiveTab = "openapi" | "har" | "curl" | "wsdl";

const IMPORT_TABS: TabItem[] = [
  { key: "openapi", icon: Upload, label: "OpenAPI" },
  { key: "har", icon: Upload, label: "HAR" },
  { key: "curl", icon: Terminal, label: "cURL" },
  { key: "wsdl", icon: Upload, label: "WSDL" },
];

/** What the tabs that import requests (all but WSDL) say alike. */
const REQUEST_SOURCE = {
  noResultsTitle: "No requests found",
  noun: "request(s)",
};

/** Each tab's import call; a throw (a HAR that is not JSON) is the caller's to report. */
const IMPORT_CALLS: Record<
  ActiveTab,
  (
    workspaceId: string,
    input: string,
    sanitize: boolean,
    keep?: readonly string[],
  ) => Promise<unknown>
> = {
  openapi: (workspaceId, spec, sanitize, keep) =>
    apiweave.workflows.importOpenapi({
      workspaceId,
      spec,
      sanitize,
      ...(keep ? { keep } : {}),
    }),
  har: (workspaceId, input, sanitize, keep) =>
    apiweave.workflows.importHar({
      workspaceId,
      data: JSON.parse(input) as Record<string, unknown>,
      sanitize,
      ...(keep ? { keep } : {}),
    }),
  curl: (workspaceId, curlCommand, sanitize) =>
    apiweave.workflows.importCurl({
      workspaceId,
      curlCommand,
      sanitize,
      parseOnly: true,
    }),
  wsdl: (workspaceId, wsdlText, _sanitize, keep) =>
    apiweave.workflows.importWsdl({
      workspaceId,
      wsdlText,
      ...(keep ? { keep } : {}),
    }),
};

const IMPORT_SOURCES: Record<ActiveTab, NodeImportSource> = {
  openapi: {
    groupTitle: "OpenAPI requests",
    intro:
      "Upload or paste an OpenAPI specification. Requests will be added to your Add nodes panel.",
    upload: {
      accept: ".json,.yaml,.yml",
      description: "JSON or YAML OpenAPI files",
    },
    pasteLabel: "Or paste OpenAPI spec",
    pastePlaceholder: "Paste OpenAPI JSON/YAML here…",
    sanitizeClassName: "flex items-center gap-4",
    trimInput: false,
    missingInput: "Please upload or paste an OpenAPI file",
    ...REQUEST_SOURCE,
    noResultsText: "Could not parse any requests from the OpenAPI file",
  },
  har: {
    groupTitle: "HAR requests",
    intro:
      "Upload or paste a HAR (HTTP Archive) file. Requests will be added to your Add nodes panel.",
    upload: { accept: ".json,.har", description: "JSON or HAR files" },
    pasteLabel: "Or paste HAR content",
    pastePlaceholder: "Paste HAR JSON here…",
    sanitizeClassName: "space-y-3",
    trimInput: false,
    missingInput: "Please upload or paste a HAR file",
    ...REQUEST_SOURCE,
    noResultsText: "Could not parse any requests from the HAR file",
  },
  curl: {
    groupTitle: "cURL requests",
    intro:
      "Paste one or more curl commands. They will be parsed and added to your Add nodes panel.",
    pasteLabel: "cURL commands",
    pastePlaceholder:
      'Paste curl command(s) here. Example:\ncurl -X GET "https://api.example.com/users"\ncurl -X POST "https://api.example.com/users" -H "Content-Type: application/json" -d \'{"name": "John"}\'\n\nOr multiple commands separated by && or on separate lines',
    sanitizeClassName: "",
    trimInput: true,
    missingInput: "Please paste curl command(s)",
    ...REQUEST_SOURCE,
    noResultsText: "Could not parse any requests from the curl command(s)",
  },
  wsdl: {
    groupTitle: "WSDL operations",
    intro:
      "Paste a WSDL 1.1 document or choose a file. Each SOAP operation becomes one POST node that sends an envelope to the address its port declares.",
    upload: { accept: ".wsdl,.xml", description: "WSDL or XML files" },
    pasteLabel: "WSDL",
    pastePlaceholder:
      'Paste a WSDL 1.1 document here, for example a <definitions xmlns="http://schemas.xmlsoap.org/wsdl/" ...> block.',
    trimInput: true,
    missingInput: "Paste a WSDL document or choose a file",
    noResultsTitle: "No operations found",
    noResultsText: "The WSDL declares no SOAP operation with an address",
    noun: "SOAP request(s)",
  },
};

interface FileUploadDropzoneProps {
  accept: string;
  description: string;
  onFileSelect: (file: File) => void;
}

export function FileUploadDropzone({
  accept,
  description,
  onFileSelect,
}: FileUploadDropzoneProps) {
  return (
    <FileDropZone
      title="Click to upload or drag and drop"
      hint={description}
      accept={accept}
      inputAriaLabel={description}
      onFileSelect={onFileSelect}
    />
  );
}

interface PasteAreaFieldProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}

export function PasteAreaField({
  label,
  placeholder,
  value,
  onChange,
}: PasteAreaFieldProps) {
  return (
    <FormField label={label}>
      <TextArea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-40 font-mono text-body"
      />
    </FormField>
  );
}

interface SanitizeCheckboxProps {
  checked: boolean;
  onChange: (value: boolean) => void;
}

export function SanitizeCheckbox({ checked, onChange }: SanitizeCheckboxProps) {
  return (
    <CheckboxOption
      label="Sanitize secrets"
      checked={checked}
      onChange={onChange}
    />
  );
}

interface ImportActionButtonProps {
  disabled: boolean;
  loading: boolean;
  onClick: () => void;
}

export function ImportActionButton({
  disabled,
  loading,
  onClick,
}: ImportActionButtonProps) {
  return (
    <Button
      onClick={onClick}
      disabled={disabled}
      variant="primary"
      fullWidth
      loading={loading}
    >
      {loading ? "Processing…" : "Add to nodes"}
    </Button>
  );
}

export function ImportToNodesPanel({
  isOpen,
  onClose,
  workflowId,
  onTemplatesSaved,
}: ImportToNodesPanelProps) {
  const { workspaceId } = useScopeContext();
  const { addImportedGroup } = usePalette();
  const [activeTab, setActiveTab] = useState<ActiveTab>("openapi");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [message, setMessage] = useState<ImportMessage | null>(null);
  const [uploadedFile, setUploadedFile] = useState<string | null>(null);
  const [pastedText, setPastedText] = useState<string>("");
  const [sanitize, setSanitize] = useState<boolean>(true);
  const own = useOwnValues(
    `${activeTab}\n${sanitize}\n${pastedText || uploadedFile || ""}`,
  );

  if (!isOpen) return null;

  const handleFileSelect = (file: File): void => {
    const reader = new FileReader();
    reader.onload = (e: ProgressEvent<FileReader>) => {
      const result = e.target?.result;
      if (typeof result === "string") {
        // The WSDL tab imports what its text box holds, so a chosen file fills it.
        if (activeTab === "wsdl") {
          setUploadedFile(null);
          setPastedText(result);
        } else {
          setUploadedFile(result);
          setPastedText("");
        }
        setMessage(null);
      }
    };
    reader.readAsText(file);
  };

  const saveTemplatesToWorkflow = async (templates: Node[]): Promise<void> => {
    try {
      onTemplatesSaved(
        await apiweave.workflows.saveTemplates(
          workspaceId || "",
          workflowId,
          templates,
        ),
      );
    } catch (error) {
      importPanelLog.error("Error saving templates to workflow:", error);
      throw error;
    }
  };

  const nodesToPaletteItems = (nodes: Node[]): PaletteItem[] => {
    return nodes.map((node) => ({
      label: node.label || node.config?.url || "Request",
      url: node.config?.url || "",
      method: node.config?.method || "GET",
      headers: node.config?.headers || "",
      body: node.config?.body || "",
      queryParams: node.config?.queryParams || "",
      pathVariables: node.config?.pathVariables || "",
      cookies: node.config?.cookies || "",
      timeout: node.config?.timeout || 30,
      openapiMeta: node.config?.openapiMeta || null,
      ...(node.config?.responseSchemas
        ? { responseSchemas: node.config.responseSchemas }
        : {}),
    }));
  };

  const importInput = pastedText || uploadedFile || "";

  const isBlankInput = (source: NodeImportSource): boolean =>
    source.trimInput ? !importInput.trim() : !importInput;

  const handleImport = async (): Promise<void> => {
    const source = IMPORT_SOURCES[activeTab];
    setIsLoading(true);
    setMessage(null);

    try {
      if (isBlankInput(source)) {
        setMessage({
          type: "error",
          title: "Error",
          text: source.missingInput,
        });
        return;
      }

      const result = (await IMPORT_CALLS[activeTab](
        workspaceId || "",
        importInput,
        sanitize,
        own.keep,
      )) as { nodes?: Node[]; references?: ImportReference[] };
      // Ask first: the next click imports with what was ticked.
      if (own.keep === undefined && result.references?.length) {
        own.found(result.references);
        return;
      }
      // Every importer answers a workflow-shaped graph, Start and End included.
      // Only the request nodes belong in the palette and in the saved templates.
      const requestNodes = (result.nodes || []).filter(
        (node) => !isWorkflowBoundaryNode(node),
      );

      if (requestNodes.length === 0) {
        setMessage({
          type: "error",
          title: source.noResultsTitle,
          text: source.noResultsText,
        });
        return;
      }

      await saveTemplatesToWorkflow(requestNodes);
      own.reset();
      addImportedGroup({
        title: source.groupTitle,
        id: `${activeTab}-${workflowId}`,
        items: nodesToPaletteItems(requestNodes),
      } as ImportedGroupPayload);

      setMessage({
        type: "success",
        title: "Import successful",
        text: `${requestNodes.length} ${source.noun} saved and added to Add nodes panel`,
      });

      setTimeout(() => {
        onClose();
        setUploadedFile(null);
        setPastedText("");
      }, 2000);
    } catch (error) {
      setMessage({
        type: "error",
        title: "Error",
        text: error instanceof Error ? error.message : "An error occurred",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleTabChange = (tab: ActiveTab): void => {
    setActiveTab(tab);
    setMessage(null);
    setUploadedFile(null);
    setPastedText("");
  };

  const activeSource = IMPORT_SOURCES[activeTab];

  return (
    <Modal isOpen onClose={onClose} title="Import to add nodes">
      <PanelTabs
        tabs={IMPORT_TABS}
        activeTab={activeTab}
        onTabChange={(key) => handleTabChange(key as ActiveTab)}
      />
      <div id={`panel-tab-${activeTab}`} role="tabpanel" className="p-6">
        <ImportMessageNotice message={message} />

        <div className="space-y-4">
          <Notice tone="info">
            <span>{activeSource.intro}</span>
          </Notice>

          {activeSource.upload && (
            <FileUploadDropzone
              accept={activeSource.upload.accept}
              description={activeSource.upload.description}
              onFileSelect={handleFileSelect}
            />
          )}

          <PasteAreaField
            label={activeSource.pasteLabel}
            placeholder={activeSource.pastePlaceholder}
            value={pastedText}
            onChange={(val) => {
              setPastedText(val);
              setUploadedFile(null);
            }}
          />

          {activeSource.sanitizeClassName !== undefined && (
            <div className={activeSource.sanitizeClassName || undefined}>
              <SanitizeCheckbox checked={sanitize} onChange={setSanitize} />
            </div>
          )}

          <ImportOwnValues values={own} />

          <ImportActionButton
            disabled={isLoading || isBlankInput(activeSource)}
            loading={isLoading}
            onClick={() => void handleImport()}
          />
        </div>
      </div>
    </Modal>
  );
}

export default ImportToNodesPanel;
