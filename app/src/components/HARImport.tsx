import { useState } from "react";
import { Upload, FileText } from "lucide-react";
import { usePalette } from "../contexts/PaletteContext";
import { Button } from "./atoms/Button";
import { Card } from "./molecules/Card";
import { Modal } from "./molecules/Modal";
import { CheckboxOption } from "./molecules/CheckboxOption";
import { ImportFilePicker } from "./molecules/ImportFilePicker";
import { Input } from "./atoms/Input";
import { Notice } from "./molecules/Notice";
import { ImportOwnValues } from "./molecules/ImportOwnValues";
import { useOwnValues } from "../hooks/useOwnValues";
import type { ImportReference } from "@shared/types/ImportReference";
import { useScopeContext } from "../hooks/useScopeContext";
import { apiweave } from "../utils/apiweaveClient";
import { getLogger } from "../utils/logger";

const harImportLog = getLogger("HARImport");

interface HARPreviewEntry {
  method: string;
  url: string;
  headers?: string;
  body?: string;
  time?: number;
}

interface HARImportDryRunStats {
  totalEntries?: number;
  nodes?: number;
  edges?: number;
}

interface HARImportDryRunResult {
  stats: HARImportDryRunStats;
  preview: HARPreviewEntry[];
  items: HARPreviewEntry[];
  references?: ImportReference[];
}

interface HARImportProps {
  onClose: () => void;
  onImportSuccess?: (result: HARImportDryRunResult) => void;
}

function getMethodBadgeClasses(method: string): string {
  switch (method) {
    case "GET":
      return "bg-status-info/10 text-status-info";
    case "POST":
      return "bg-status-success/10 text-status-success";
    case "PUT":
      return "bg-status-warning/10 text-status-warning";
    case "DELETE":
      return "bg-status-error/10 text-status-error";
    default:
      return "bg-well text-text-primary shadow-inset";
  }
}

export function HARImport({ onClose, onImportSuccess }: HARImportProps) {
  const { workspaceId } = useScopeContext();
  const [harFile, setHarFile] = useState<File | null>(null);
  const [harJson, setHarJson] = useState<Record<string, unknown> | null>(null);
  const [sanitize, setSanitize] = useState(true);
  const [dryRunResult, setDryRunResult] =
    useState<HARImportDryRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [groupTitle, setGroupTitle] = useState("");
  const { addImportedGroup } = usePalette();
  const own = useOwnValues(harJson);
  const [importing, setImporting] = useState(false);

  const handleFileSelect = (file: File) => {
    setHarFile(file);
    setError(null);
    setDryRunResult(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        setHarJson(json);
      } catch (err) {
        setError("Invalid HAR file: " + (err as Error).message);
        setHarJson(null);
      }
    };
    reader.readAsText(file);
  };

  const dryRun = async (
    data: Record<string, unknown>,
    keep?: readonly string[],
  ): Promise<HARImportDryRunResult> =>
    (await apiweave.workflows.importHar({
      workspaceId: workspaceId || "",
      data,
      sanitize,
      dryRun: true,
      ...(keep?.length ? { keep } : {}),
    })) as HARImportDryRunResult;

  const handlePreview = async () => {
    if (!harJson) {
      setError("Please select a HAR file first");
      return;
    }

    setError(null);
    setDryRunResult(null);

    // fallow-ignore-next-line code-duplication -- the preview handlers of the three import dialogs share their setState preamble and try/catch by design; each calls its own IPC import with its own payload, so there is no shared behaviour to extract.
    try {
      const result = await dryRun(harJson);
      own.found(result.references);
      setDryRunResult(result);
    } catch (err) {
      harImportLog.error("Preview error:", err);
      setError((err as Error).message);
    }
  };

  const handleImport = async () => {
    if (!harFile) {
      setError("Please select a HAR file first");
      return;
    }
    if (!harJson || !dryRunResult || !Array.isArray(dryRunResult.items)) {
      setError("Please run Preview first");
      return;
    }

    // The second read takes a while: one click adds one group.
    setImporting(true);
    try {
      // The preview took nothing over; ask again for what was ticked since.
      const chosen = own.keep?.length
        ? await dryRun(harJson, own.keep)
        : dryRunResult;
      const items = chosen.items.map((entry) => ({
        label: `[${entry.method}] ${entry.url}`,
        method: entry.method || "GET",
        url: entry.url || "",
        headers: entry.headers || "",
        cookies: "",
        queryParams: "",
        pathVariables: "",
        body: entry.body || "",
        timeout: 30,
      }));

      const itemCount = items.length;
      const finalTitle =
        groupTitle && groupTitle.trim()
          ? `${groupTitle.trim()} (${itemCount})`
          : `@${harFile.name.replace(/\.(har|json)$/i, "")} (${itemCount})`;

      addImportedGroup({
        id: `grp-${Date.now()}`,
        title: finalTitle,
        items,
      });

      onImportSuccess?.(chosen);
      own.reset();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Import HAR file" size="lg">
      <div className="p-6">
        <div className="space-y-6">
          {/* Info */}
          <div>
            <p className="text-body text-text-secondary">
              Import HTTP Archive (HAR) files to automatically create API test
              workflows from recorded browser sessions or API calls.
            </p>
          </div>

          {/* File Upload */}
          <ImportFilePicker
            title="Drag & drop a HAR file, or click to browse"
            hint="Supports: .har, .json"
            accept=".har,.json"
            inputAriaLabel="HAR file upload"
            file={harFile}
            onFileSelect={handleFileSelect}
          />

          {/* Import Options */}
          {harJson && (
            <div className="space-y-4">
              <CheckboxOption
                label="Sanitize sensitive headers (Authorization, API keys, etc.)"
                checked={sanitize}
                onChange={setSanitize}
              />
            </div>
          )}

          {/* Preview Result */}
          {dryRunResult && (
            <Card title="Preview" headingLevel={3}>
              <div className="space-y-4">
                {/* Stats */}
                <div className="grid grid-cols-3 gap-4 text-center">
                  <div>
                    <p className="text-figure font-semibold text-text-primary">
                      {dryRunResult.stats?.totalEntries || 0}
                    </p>
                    <p className="text-xs text-text-secondary">
                      Total requests
                    </p>
                  </div>
                  <div>
                    <p className="text-figure font-semibold text-text-primary">
                      {dryRunResult.stats?.nodes || 0}
                    </p>
                    <p className="text-xs text-text-secondary">Nodes</p>
                  </div>
                  <div>
                    <p className="text-figure font-semibold text-text-primary">
                      {dryRunResult.stats?.edges || 0}
                    </p>
                    <p className="text-xs text-text-secondary">Edges</p>
                  </div>
                </div>

                {/* Entry Preview */}
                {dryRunResult.preview && dryRunResult.preview.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-text-primary mb-2">
                      First {dryRunResult.preview.length} requests:
                    </p>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {dryRunResult.preview.map((entry) => (
                        <div
                          key={`${entry.method}-${entry.url}-${entry.time ?? ""}`}
                          className="flex items-center gap-3 rounded-(--aw-radius-md) bg-well p-2 text-xs shadow-inset"
                        >
                          <span
                            className={`rounded-(--aw-radius-sm) px-2 py-0.5 font-medium ${getMethodBadgeClasses(entry.method)}`}
                          >
                            {entry.method}
                          </span>
                          <span className="flex-1 truncate text-text-secondary">
                            {entry.url}
                          </span>
                          <span className="text-text-secondary">
                            {entry.time}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Card>
          )}

          {/* Group Title */}
          {harJson && (
            <div className="mt-2">
              <Input
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder={harFile?.name || "My HAR group"}
                label="Palette group title (optional)"
                size="sm"
              />
            </div>
          )}

          <ImportOwnValues values={own} />

          {/* Error */}
          {error && <Notice tone="error">{error}</Notice>}

          {/* Action Buttons */}
          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-border">
            <Button
              onClick={handlePreview}
              disabled={!harJson}
              variant="secondary"
              icon={<FileText className="w-4 h-4" />}
              fullWidth
            >
              Preview
            </Button>
            <Button
              onClick={handleImport}
              disabled={!harJson || importing}
              variant="primary"
              icon={<Upload className="w-4 h-4" />}
              fullWidth
            >
              Add to nodes
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default HARImport;
