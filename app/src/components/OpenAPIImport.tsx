import { useRef, useState } from "react";
import { CheckCircle } from "lucide-react";
import { usePalette } from "../contexts/PaletteContext";
import { Button } from "./atoms/Button";
import { Modal } from "./molecules/Modal";
import { Input } from "./atoms/Input";
import { Select } from "./atoms/Select";
import { Toggle } from "./atoms/Toggle";
import { Card } from "./molecules/Card";
import { CheckboxOption } from "./molecules/CheckboxOption";
import { ImportFilePicker } from "./molecules/ImportFilePicker";
import { KeyValueList } from "./molecules/KeyValueList";
import { Notice } from "./molecules/Notice";
import { ImportOwnValues } from "./molecules/ImportOwnValues";
import { useOwnValues } from "../hooks/useOwnValues";
import { useScopeContext } from "../hooks/useScopeContext";
import { apiweave } from "../utils/apiweaveClient";
import type { OpenAPIImportProps } from "../types/OpenAPIImportProps";
import type { PreviewNode } from "../types/PreviewNode";
import type { PreviewData } from "../types/PreviewData";
import type { ImportedItem } from "../types/ImportedItem";

export function OpenAPIImport({
  onClose,
  onImportSuccess,
}: OpenAPIImportProps) {
  const { workspaceId } = useScopeContext();
  const [openapiFile, setOpenapiFile] = useState<File | null>(null);
  const [openapiJson, setOpenapiJson] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [baseUrl, setBaseUrl] = useState<string>("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sanitize, setSanitize] = useState<boolean>(true);
  const [schemaAssertions, setSchemaAssertions] = useState<boolean>(true);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewParamsKey, setPreviewParamsKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [groupTitle, setGroupTitle] = useState<string>("");
  const { addImportedGroup } = usePalette();
  const own = useOwnValues(openapiFile);
  // Typed into Custom base URL, unlike one a file filled in or one picked from its servers.
  const typedBaseUrl = useRef(false);

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;

    if (!file.name.endsWith(".json")) {
      setError("Please upload a JSON file (.json)");
      return;
    }

    setError(null);
    setOpenapiFile(file);
    // What the last file offered is not this one's, and its server is not typed by anyone.
    setPreview(null);
    if (!typedBaseUrl.current) setBaseUrl("");

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target?.result as string) as Record<
          string,
          unknown
        >;
        setOpenapiJson(parsed);

        const firstServer = Array.isArray(parsed.servers)
          ? (parsed.servers[0] as Record<string, unknown> | undefined)
          : undefined;
        if (!typedBaseUrl.current && typeof firstServer?.url === "string") {
          setBaseUrl(firstServer.url);
        }
      } catch {
        setError("Invalid JSON format");
      }
    };
    reader.readAsText(file);
  };

  const getPreviewParamsKey = (file: File): string =>
    JSON.stringify({
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      baseUrl,
      tags: [...selectedTags].sort(),
      sanitize,
      schemaAssertions,
    });

  const dryRun = async (
    file: File,
    keep?: readonly string[],
  ): Promise<PreviewData> =>
    (await apiweave.workflows.importOpenapi({
      workspaceId: workspaceId || "",
      spec: await file.text(),
      ...(baseUrl ? { baseUrl } : {}),
      ...(selectedTags.length > 0 ? { tagFilter: selectedTags } : {}),
      sanitize,
      schemaAssertions,
      dryRun: true,
      ...(keep?.length ? { keep } : {}),
    })) as PreviewData;

  const handlePreview = async () => {
    if (!openapiFile) {
      setError("Please select an OpenAPI file");
      return;
    }

    setError(null);
    setIsLoading(true);

    try {
      const data = await dryRun(openapiFile);
      own.found(data.references);
      setPreview(data);
      setPreviewParamsKey(getPreviewParamsKey(openapiFile));
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "An unknown error occurred";
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const isPreviewStale =
    !openapiFile ||
    previewParamsKey === null ||
    previewParamsKey !== getPreviewParamsKey(openapiFile);

  const handleImport = async () => {
    if (!openapiFile) {
      setError("Please select an OpenAPI file");
      return;
    }
    if (!preview || !preview.nodes) {
      setError("Please run Preview first");
      return;
    }
    if (isPreviewStale) {
      setError("Inputs changed since the last preview. Please preview again.");
      return;
    }

    setIsLoading(true);
    try {
      // The preview took nothing over; ask again for what was ticked since.
      const chosen = own.keep?.length
        ? await dryRun(openapiFile, own.keep)
        : preview;
      const items: ImportedItem[] = (chosen.nodes || [])
        .filter((n): n is PreviewNode => n.type === "http-request")
        .map((n) => ({
          label: n.label || "Untitled",
          method: n.config?.method || "GET",
          url: n.config?.url || "",
          headers: n.config?.headers || "",
          cookies: n.config?.cookies || "",
          queryParams: n.config?.queryParams || "",
          pathVariables: n.config?.pathVariables || "",
          body: n.config?.body || "",
          timeout: n.config?.timeout || 30,
          openapiMeta: null,
          ...(n.config?.responseSchemas
            ? { responseSchemas: n.config.responseSchemas }
            : {}),
        }));

      const itemCount = items.length;
      let finalTitle =
        groupTitle && groupTitle.trim()
          ? `${groupTitle.trim()} (${itemCount})`
          : `@${openapiFile.name.replace(/\.(json|yaml|yml)$/i, "")} (${itemCount})`;

      addImportedGroup({
        id: `grp-${Date.now()}`,
        title: finalTitle,
        items,
      });

      own.reset();
      onClose();
      onImportSuccess?.();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "An unknown error occurred";
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleServerSelect = (serverUrl: string) => {
    typedBaseUrl.current = false;
    setBaseUrl(serverUrl);
  };

  const handleTagToggle = (tagName: string) => {
    setSelectedTags((prev) => {
      if (prev.includes(tagName)) {
        return prev.filter((t) => t !== tagName);
      }
      return [...prev, tagName];
    });
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Import OpenAPI"
      size="lg"
      footer={
        <div className="flex w-full justify-between">
          <Button onClick={onClose} variant="ghost" disabled={isLoading}>
            Cancel
          </Button>
          <div className="flex gap-2">
            <Button
              onClick={handlePreview}
              variant="secondary"
              disabled={!openapiFile || isLoading}
              loading={isLoading}
            >
              Preview
            </Button>
            <Button
              onClick={handleImport}
              variant="primary"
              disabled={!preview || isPreviewStale || isLoading}
              title={
                preview && isPreviewStale
                  ? "Inputs changed since the last preview. Preview again before importing."
                  : undefined
              }
            >
              Add to nodes
            </Button>
          </div>
        </div>
      }
    >
      <div className="p-4 space-y-4">
        {/* File Upload Area */}
        <ImportFilePicker
          title="Drag & drop an OpenAPI JSON file, or click to browse"
          hint="Supports: .json"
          accept=".json"
          inputAriaLabel="OpenAPI file upload"
          file={openapiFile}
          onFileSelect={handleFileUpload}
        />

        {/* Options */}
        {openapiJson && (
          <div className="space-y-4">
            {/* Server Selection */}
            {preview?.availableServers &&
              preview.availableServers.length > 0 && (
                <div>
                  <label
                    htmlFor="openapi-base-url"
                    className="block text-body font-medium text-text-primary mb-2"
                  >
                    Base URL (server)
                  </label>
                  <Select
                    id="openapi-base-url"
                    value={baseUrl}
                    onChange={(e) => handleServerSelect(e.target.value)}
                    className="font-mono"
                  >
                    <option value="">Select a server</option>
                    {preview.availableServers.map((server) => (
                      <option key={server.url} value={server.url}>
                        {server.url}{" "}
                        {server.description && `(${server.description})`}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

            {/* Custom Base URL */}
            <div>
              <label
                htmlFor="openapi-custom-base-url"
                className="block text-body font-medium text-text-primary mb-2"
              >
                Custom base URL (optional)
              </label>
              <Input
                id="openapi-custom-base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => {
                  typedBaseUrl.current = e.target.value.trim() !== "";
                  setBaseUrl(e.target.value);
                }}
                placeholder="https://api.example.com"
              />
            </div>

            {/* Tag Filter */}
            {preview?.availableTags && preview.availableTags.length > 0 && (
              <div>
                <div className="block text-body font-medium text-text-primary mb-2">
                  Filter by tags (select to import only specific tags)
                </div>
                <div className="flex flex-wrap gap-2">
                  {preview.availableTags.map((tag) => (
                    <Button
                      key={tag.name}
                      onClick={() => handleTagToggle(tag.name)}
                      variant={
                        selectedTags.includes(tag.name)
                          ? "primary"
                          : "secondary"
                      }
                      size="xs"
                      className="rounded-(--aw-radius-sm) font-mono"
                      title={tag.description}
                    >
                      {tag.name}
                    </Button>
                  ))}
                </div>
                {selectedTags.length === 0 && (
                  <p className="text-xs text-text-secondary mt-1">
                    No tags selected — all endpoints will be imported
                  </p>
                )}
              </div>
            )}

            {/* Sanitize Option */}
            <CheckboxOption
              label="Sanitize sensitive headers (Authorization, API keys)"
              checked={sanitize}
              onChange={setSanitize}
            />

            <Toggle
              label="Add schema assertions: check each response body against the spec's schema for its status"
              checked={schemaAssertions}
              onChange={(e) => setSchemaAssertions(e.target.checked)}
            />

            {/* Group Title */}
            <div>
              <label
                htmlFor="openapi-palette-group-title"
                className="block text-body font-medium text-text-primary mb-2"
              >
                Palette group title (optional)
              </label>
              <Input
                id="openapi-palette-group-title"
                type="text"
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder={openapiFile?.name || "My API group"}
              />
            </div>
          </div>
        )}

        {/* Error Display */}
        {error && <Notice tone="error">{error}</Notice>}

        {/* Preview Display */}
        {preview && (
          <Card title="Preview" icon={CheckCircle} headingLevel={3}>
            <KeyValueList
              items={[
                {
                  label: "API",
                  value: `${preview.stats?.apiTitle} (v${preview.stats?.apiVersion})`,
                },
                {
                  label: "Endpoints",
                  value: String(preview.stats?.totalEndpoints ?? ""),
                },
                {
                  label: "Total nodes",
                  value: String(preview.workflow?.nodeCount ?? ""),
                },
                ...(selectedTags.length > 0
                  ? [{ label: "Selected tags", value: selectedTags.join(", ") }]
                  : []),
              ]}
            />

            {/* Node Preview */}
            {preview.nodes && preview.nodes.length > 2 && (
              <div className="mt-4">
                <h4 className="text-xs font-semibold text-text-primary mb-2">
                  Sample endpoints (first 5):
                </h4>
                <div className="space-y-1">
                  {preview.nodes.slice(1, 6).map((node) => (
                    <div
                      key={
                        node.label ??
                        node.config?.method ??
                        node.type ??
                        "endpoint"
                      }
                      className="rounded-(--aw-radius-sm) bg-well px-2 py-1 text-xs shadow-inset"
                    >
                      <span className="font-mono text-primary">
                        {node.config?.method}
                      </span>{" "}
                      <span className="text-text-primary">{node.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        )}

        <ImportOwnValues values={own} />
      </div>
    </Modal>
  );
}

export default OpenAPIImport;
