import {
  useState,
} from "react";
import { Upload, Terminal } from "lucide-react";
import { usePalette } from "../contexts/PaletteContext";
import { Button } from "./atoms/Button";
import { Modal } from "./molecules/Modal";
import { PanelTabs } from "./molecules/PanelTabs";
import type { TabItem } from "../types";
import { TextArea } from "./atoms/TextArea";
import { CheckboxOption } from "./molecules/CheckboxOption";
import { FileDropZone } from "./molecules/FileDropZone";
import { FormField } from "./molecules/FormField";
import { Notice } from "./molecules/Notice";
import { apiweave } from "../utils/apiweaveClient";
import { useScopeContext } from "../hooks/useScopeContext";
import { getLogger } from "../utils/logger";
import type { JsonValue } from "@shared/types/JsonValue";
import type { Workflow } from "@shared/types/Workflow";

const importPanelLog = getLogger("ImportToNodesPanel");

interface MessageState {
  type: "success" | "error";
  title: string;
  text: string;
}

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
  const [message, setMessage] = useState<MessageState | null>(null);
  const [uploadedFile, setUploadedFile] = useState<string | null>(null);
  const [pastedText, setPastedText] = useState<string>("");
  const [sanitize, setSanitize] = useState<boolean>(true);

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

  const saveTemplatesToWorkflow = async (
    templates: Node[],
    _sourceType: string,
  ): Promise<void> => {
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

  const handleImportOpenAPI = async (): Promise<void> => {
    setIsLoading(true);
    setMessage(null);

    try {
      let fileContent: string;
      if (pastedText) {
        fileContent = pastedText;
      } else if (uploadedFile) {
        fileContent = uploadedFile;
      } else {
        setMessage({
          type: "error",
          title: "Error",
          text: "Please upload or paste an OpenAPI file",
        });
        setIsLoading(false);
        return;
      }

      const result = (await apiweave.workflows.importOpenapi({
        workspaceId: workspaceId || "",
        spec: fileContent,
        sanitize,
      })) as { nodes?: Node[] };

      const nodes = result.nodes || [];

      if (nodes.length > 0) {
        await saveTemplatesToWorkflow(nodes, "openapi");

        const items = nodesToPaletteItems(nodes);
        addImportedGroup({
          title: "OpenAPI requests",
          id: `openapi-${workflowId}`,
          items: items,
        } as ImportedGroupPayload);

        setMessage({
          type: "success",
          title: "Import successful",
          text: `${items.length} request(s) saved and added to Add nodes panel`,
        });

        setTimeout(() => {
          onClose();
          setUploadedFile(null);
          setPastedText("");
        }, 2000);
      } else {
        setMessage({
          type: "error",
          title: "No requests found",
          text: "Could not parse any requests from the OpenAPI file",
        });
      }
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

  const handleImportHAR = async (): Promise<void> => {
    setIsLoading(true);
    setMessage(null);

    try {
      let fileContent: string;
      if (pastedText) {
        fileContent = pastedText;
      } else if (uploadedFile) {
        fileContent = uploadedFile;
      } else {
        setMessage({
          type: "error",
          title: "Error",
          text: "Please upload or paste a HAR file",
        });
        setIsLoading(false);
        return;
      }

      const result = (await apiweave.workflows.importHar({
        workspaceId: workspaceId || "",
        data: JSON.parse(fileContent) as Record<string, unknown>,
        sanitize,
      })) as { nodes?: Node[] };

      const nodes = result.nodes || [];

      if (nodes.length > 0) {
        await saveTemplatesToWorkflow(nodes, "har");

        const items = nodesToPaletteItems(nodes);
        addImportedGroup({
          title: "HAR requests",
          id: `har-${workflowId}`,
          items: items,
        } as ImportedGroupPayload);

        setMessage({
          type: "success",
          title: "Import successful",
          text: `${items.length} request(s) saved and added to Add nodes panel`,
        });

        setTimeout(() => {
          onClose();
          setUploadedFile(null);
          setPastedText("");
        }, 2000);
      } else {
        setMessage({
          type: "error",
          title: "No requests found",
          text: "Could not parse any requests from the HAR file",
        });
      }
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

  const handleImportCurl = async (): Promise<void> => {
    setIsLoading(true);
    setMessage(null);

    try {
      if (!pastedText.trim()) {
        setMessage({
          type: "error",
          title: "Error",
          text: "Please paste curl command(s)",
        });
        setIsLoading(false);
        return;
      }

      const result = (await apiweave.workflows.importCurl({
        workspaceId: workspaceId || "",
        curlCommand: pastedText,
        sanitize,
        parseOnly: true,
      })) as { nodes?: Node[] };

      const nodes = result.nodes || [];

      if (nodes.length > 0) {
        await saveTemplatesToWorkflow(nodes, "curl");

        const items = nodesToPaletteItems(nodes);
        addImportedGroup({
          title: "cURL requests",
          id: `curl-${workflowId}`,
          items: items,
        } as ImportedGroupPayload);

        setMessage({
          type: "success",
          title: "Import successful",
          text: `${items.length} request(s) saved and added to Add nodes panel`,
        });

        setTimeout(() => {
          onClose();
          setPastedText("");
        }, 2000);
      } else {
        setMessage({
          type: "error",
          title: "No requests found",
          text: "Could not parse any requests from the curl command(s)",
        });
      }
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

  const handleImportWsdl = async (): Promise<void> => {
    setIsLoading(true);
    setMessage(null);
    try {
      if (!pastedText.trim()) {
        setMessage({ type: "error", title: "Error", text: "Paste a WSDL document or choose a file" });
        return;
      }
      const result = (await apiweave.workflows.importWsdl({
        workspaceId: workspaceId || "",
        wsdlText: pastedText,
      })) as { nodes?: Node[] };
      const nodes = result.nodes || [];
      if (nodes.length === 0) {
        setMessage({ type: "error", title: "No operations found", text: "The WSDL declares no SOAP operation with an address" });
        return;
      }
      await saveTemplatesToWorkflow(nodes, "wsdl");
      addImportedGroup({
        title: "WSDL operations",
        id: `wsdl-${workflowId}`,
        items: nodesToPaletteItems(nodes),
      } as ImportedGroupPayload);
      setMessage({
        type: "success",
        title: "Import successful",
        text: `${nodes.length} SOAP request(s) saved and added to Add nodes panel`,
      });
      setTimeout(() => {
        onClose();
        setPastedText("");
      }, 2000);
    } catch (error) {
      setMessage({ type: "error", title: "Error", text: error instanceof Error ? error.message : "An error occurred" });
    } finally {
      setIsLoading(false);
    }
  };

  const handleImport = (): void => {
    if (activeTab === "openapi") {
      handleImportOpenAPI();
    } else if (activeTab === "har") {
      handleImportHAR();
    } else if (activeTab === "curl") {
      handleImportCurl();
    } else if (activeTab === "wsdl") {
      void handleImportWsdl();
    }
  };

  const handleTabChange = (tab: ActiveTab): void => {
    setActiveTab(tab);
    setMessage(null);
    setUploadedFile(null);
    setPastedText("");
  };

  return (
    <Modal isOpen onClose={onClose} title="Import to add nodes">
      <PanelTabs
        tabs={IMPORT_TABS}
        activeTab={activeTab}
        onTabChange={(key) => handleTabChange(key as ActiveTab)}
      />
      <div id={`panel-tab-${activeTab}`} role="tabpanel" className="p-6">
        {/* Messages */}
        {message && (
          <div className="mb-4">
            <Notice
              tone={message.type}
              title={message.title}
              live
            >
              {message.text}
            </Notice>
          </div>
        )}

        {/* OpenAPI Tab */}
        {activeTab === "openapi" && (
          <div className="space-y-4">
            <Notice tone="info">
              <span>
                Upload or paste an OpenAPI specification. Requests will be added
                to your Add nodes panel.
              </span>
            </Notice>

            <FileUploadDropzone
              accept=".json,.yaml,.yml"
              description="JSON or YAML OpenAPI files"
              onFileSelect={handleFileSelect}
            />

            <PasteAreaField
              label="Or paste OpenAPI spec"
              placeholder="Paste OpenAPI JSON/YAML here…"
              value={pastedText}
              onChange={(val) => {
                setPastedText(val);
                setUploadedFile(null);
              }}
            />

            <div className="flex items-center gap-4">
              <SanitizeCheckbox checked={sanitize} onChange={setSanitize} />
            </div>

            <ImportActionButton
              disabled={isLoading || (!uploadedFile && !pastedText)}
              loading={isLoading}
              onClick={handleImport}
            />
          </div>
        )}

        {/* HAR Tab */}
        {activeTab === "har" && (
          <div className="space-y-4">
            <Notice tone="info">
              <span>
                Upload or paste a HAR (HTTP Archive) file. Requests will be
                added to your Add nodes panel.
              </span>
            </Notice>

            <FileUploadDropzone
              accept=".json,.har"
              description="JSON or HAR files"
              onFileSelect={handleFileSelect}
            />

            <PasteAreaField
              label="Or paste HAR content"
              placeholder="Paste HAR JSON here…"
              value={pastedText}
              onChange={(val) => {
                setPastedText(val);
                setUploadedFile(null);
              }}
            />

            <div className="space-y-3">
              <SanitizeCheckbox checked={sanitize} onChange={setSanitize} />
            </div>

            <ImportActionButton
              disabled={isLoading || (!uploadedFile && !pastedText)}
              loading={isLoading}
              onClick={handleImport}
            />
          </div>
        )}

        {/* Curl Tab */}
        {activeTab === "curl" && (
          <div className="space-y-4">
            <Notice tone="info">
              <span>
                Paste one or more curl commands. They will be parsed and added
                to your Add nodes panel.
              </span>
            </Notice>

            <PasteAreaField
              label="cURL commands"
              placeholder={'Paste curl command(s) here. Example:\ncurl -X GET "https://api.example.com/users"\ncurl -X POST "https://api.example.com/users" -H "Content-Type: application/json" -d \'{"name": "John"}\'\n\nOr multiple commands separated by && or on separate lines'}
              value={pastedText}
              onChange={setPastedText}
            />

            <div>
              <SanitizeCheckbox checked={sanitize} onChange={setSanitize} />
            </div>

            <ImportActionButton
              disabled={isLoading || !pastedText.trim()}
              loading={isLoading}
              onClick={handleImport}
            />
          </div>
        )}

        {/* WSDL Tab */}
        {activeTab === "wsdl" && (
          <div className="space-y-4">
            <Notice tone="info">
              <span>
                Paste a WSDL 1.1 document or choose a file. Each SOAP operation
                becomes one POST node that sends an envelope to the address its
                port declares.
              </span>
            </Notice>
            <FileUploadDropzone
              accept=".wsdl,.xml"
              description="WSDL or XML files"
              onFileSelect={handleFileSelect}
            />
            <PasteAreaField
              label="WSDL"
              placeholder={'Paste a WSDL 1.1 document here, for example a <definitions xmlns="http://schemas.xmlsoap.org/wsdl/" ...> block.'}
              value={pastedText}
              onChange={setPastedText}
            />
            <ImportActionButton disabled={isLoading || !pastedText.trim()} loading={isLoading} onClick={handleImport} />
          </div>
        )}
      </div>
    </Modal>
  );
}

export default ImportToNodesPanel;
