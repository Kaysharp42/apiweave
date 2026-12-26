import {
  useMemo,
  useState,
  type ComponentType,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  JsonViewer,
  type CustomComponentProps,
  type CustomNodeDefinition,
  type JsonEditorProps,
  type NodeData,
} from "json-edit-react";
import { toast } from "sonner";
import {
  Braces,
  Clock,
  Cookie,
  Copy,
  Eye,
  FileCode,
  Gauge,
  HardDriveDownload,
  ListFilter,
  Network,
  Send,
  TableProperties,
  Variable,
  type LucideIcon,
} from "lucide-react";
import { buildBodyExtractorPath } from "@shared/extractors/extractorPath";
import type { SentCookie } from "@shared/types/SentCookie";
import type {
  ApiResponse,
  NodeResultMetadata,
  TabItem,
  ResponseInspectorProps,
} from "../../types";
import { suggestVariableName } from "../../utils/extractorVariableName";
import { previewValue } from "../../utils/previewValue";
import { formatBytes } from "../../utils/formatBytes";
import { httpStatusVariant } from "../../utils/httpStatusVariant";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import {
  JSON_EDITOR_THEME,
  JSON_TREE_LAYOUT,
} from "../../constants/jsonEditorTheme";
import { Card } from "./Card";
import { EmptyState } from "./EmptyState";
import { NameValueTable } from "./NameValueTable";
import { PanelTabs } from "./PanelTabs";
import { SaveVariablePopover } from "./SaveVariablePopover";
import { SentRequestView } from "./SentRequestView";
import {
  JSON_TREE_ACTION_RESET,
  JSON_TREE_COPY_BUTTON,
  JsonTreeActionPill,
} from "./JsonTreeActions";

type ResponseInspectorTab =
  "tree" | "raw" | "headers" | "cookies" | "preview" | "timing" | "request";

/** A request that got no answer has nothing else to show. */
function initialTab(
  response: ApiResponse | null,
  metadata: NodeResultMetadata | undefined,
  request: ResponseInspectorProps["request"],
): ResponseInspectorTab {
  if (request && !response?.status) return "request";
  return getDefaultTab(response, metadata);
}

function requestSize(
  request: ResponseInspectorProps["request"],
): number | undefined {
  if (!request) return undefined;
  const sentNothing = (request.body ?? request.binary) === undefined;
  return sentNothing ? 0 : request.bodySizeBytes;
}

interface CookieRow {
  name: string;
  value: string;
  attributes: string[];
  path?: string;
  domain?: string;
  expires?: string;
  sameSite?: string;
  secure: boolean;
  httpOnly: boolean;
}

type CardIcon = ComponentType<{ className?: string }>;

function createCardIcon(Icon: LucideIcon): CardIcon {
  return function CardIconComponent({ className }: { className?: string }) {
    return <Icon className={className} />;
  };
}

const BracesCardIcon = createCardIcon(Braces);
const ClockCardIcon = createCardIcon(Clock);
const CookieCardIcon = createCardIcon(Cookie);
const EyeCardIcon = createCardIcon(Eye);
const FileCodeCardIcon = createCardIcon(FileCode);
const GaugeCardIcon = createCardIcon(Gauge);
const HardDriveDownloadCardIcon = createCardIcon(HardDriveDownload);
const ListFilterCardIcon = createCardIcon(ListFilter);
const NetworkCardIcon = createCardIcon(Network);
const SendCardIcon = createCardIcon(Send);

const PREVIEW_TREE_CUSTOM_BUTTONS = [JSON_TREE_COPY_BUTTON];

const SENT_COOKIE_SOURCES: Record<
  SentCookie["source"],
  { label: string; description: string; variant: "secondary" | "info" }
> = {
  jar: {
    label: "Jar",
    description: "Sent from this run's cookie jar",
    variant: "secondary",
  },
  node: {
    label: "Node",
    description:
      "Set on this request, so it replaced any jar cookie of the same name",
    variant: "info",
  },
};

const RESPONSE_TABS: TabItem[] = [
  { key: "tree", icon: Braces, label: "Tree" },
  { key: "raw", icon: FileCode, label: "Raw" },
  { key: "headers", icon: TableProperties, label: "Headers" },
  { key: "cookies", icon: Cookie, label: "Cookies" },
  { key: "preview", icon: Eye, label: "Preview" },
  { key: "timing", icon: Gauge, label: "Timing" },
];

const REQUEST_TAB: TabItem = { key: "request", icon: Send, label: "Request" };

/** The tab strip and what it shows: a run that did not record the request keeps the tabs it had. */
function tabsFor(
  activeTab: ResponseInspectorTab,
  request: ResponseInspectorProps["request"],
): {
  tabs: TabItem[];
  shownTab: ResponseInspectorTab;
  panelName: string;
  requestPanel: ReactNode;
} {
  const tabs = request ? [...RESPONSE_TABS, REQUEST_TAB] : RESPONSE_TABS;
  const shownTab = activeTab === "request" && !request ? "tree" : activeTab;
  return {
    tabs,
    shownTab,
    panelName: tabs.find((tab) => tab.key === shownTab)?.label ?? "",
    requestPanel:
      shownTab === "request" && request ? (
        <SentRequestView request={request} />
      ) : null,
  };
}

function normalizeHeaderName(name: string): string {
  return name.trim().toLowerCase();
}

function getHeader(
  headers: Record<string, string>,
  headerName: string,
): string | undefined {
  const normalizedHeaderName = normalizeHeaderName(headerName);
  return Object.entries(headers).find(
    ([key]) => normalizeHeaderName(key) === normalizedHeaderName,
  )?.[1];
}

function getEffectiveMetadata(
  response: ApiResponse | null,
  metadata: NodeResultMetadata | undefined,
): NodeResultMetadata | undefined {
  return metadata ?? response?.metadata;
}

function getContentType(
  response: ApiResponse | null,
  metadata: NodeResultMetadata | undefined,
): string {
  const effectiveMetadata = getEffectiveMetadata(response, metadata);
  return (
    effectiveMetadata?.contentType ||
    (response ? getHeader(response.headers, "content-type") : "") ||
    ""
  ).toLowerCase();
}

function isJsonContent(
  contentType: string,
  body: unknown,
  bodyFormat?: string,
): boolean {
  return (
    bodyFormat?.toLowerCase() === "json" ||
    contentType.includes("json") ||
    typeof body === "object"
  );
}

function isHtmlContent(contentType: string, bodyFormat?: string): boolean {
  return (
    bodyFormat?.toLowerCase() === "html" || contentType.includes("text/html")
  );
}

function isImageContent(contentType: string, bodyFormat?: string): boolean {
  return (
    bodyFormat?.toLowerCase() === "image" || contentType.startsWith("image/")
  );
}

function isTextContent(contentType: string, bodyFormat?: string): boolean {
  const normalizedBodyFormat = bodyFormat?.toLowerCase();
  return (
    normalizedBodyFormat === "text" ||
    normalizedBodyFormat === "xml" ||
    normalizedBodyFormat === "html" ||
    contentType.startsWith("text/") ||
    contentType.includes("xml") ||
    contentType.includes("javascript") ||
    contentType.includes("x-www-form-urlencoded")
  );
}

function isBinaryContent(contentType: string, bodyFormat?: string): boolean {
  const normalizedBodyFormat = bodyFormat?.toLowerCase();
  return (
    normalizedBodyFormat === "binary" ||
    contentType.includes("octet-stream") ||
    contentType.includes("application/pdf") ||
    contentType.includes("application/zip")
  );
}

function getDefaultTab(
  response: ApiResponse | null,
  metadata: NodeResultMetadata | undefined,
): ResponseInspectorTab {
  if (!response) return "tree";

  const contentType = getContentType(response, metadata);
  const bodyFormat = getEffectiveMetadata(response, metadata)?.bodyFormat;

  if (isJsonContent(contentType, response.body, bodyFormat)) return "tree";
  if (
    isHtmlContent(contentType, bodyFormat) ||
    isImageContent(contentType, bodyFormat)
  )
    return "preview";
  if (isTextContent(contentType, bodyFormat)) return "raw";
  return "preview";
}

function stringifyBody(body: unknown, rawBody?: string): string {
  if (rawBody !== undefined) return rawBody;
  if (typeof body === "string") return body;
  if (body === null || body === undefined) return "";

  try {
    return JSON.stringify(body, null, 2);
  } catch {
    return String(body);
  }
}

const VALUE_PREVIEW_LIMIT = 48;

/** A collection with more children than this starts collapsed. */
const LARGE_COLLECTION_SIZE = 100;
/** Above this many characters of body, only the root starts expanded. */
const LARGE_BODY_CHARS = 100_000;

/**
 * json-edit-react mounts every row of an expanded collection, so a 1 MiB body
 * rendered fully open is hundreds of thousands of DOM nodes and freezes the
 * window. Collapsed rows never mount their children, so large bodies open one
 * level at a time and only the levels the user drills into cost anything.
 */
function treeCollapseFilter(bodyChars: number): (node: NodeData) => boolean {
  const largeBody = bodyChars > LARGE_BODY_CHARS;
  return ({ size, level }) =>
    (size ?? 0) > LARGE_COLLECTION_SIZE || (largeBody && level >= 1);
}

type ExtractedChipNodeProps = {
  readonly namesByPath: ReadonlyMap<string, readonly string[]>;
  readonly onRemove: ((variableName: string) => void) | undefined;
};

/**
 * The icon that opens the naming popover, rendered by json-edit-react into the
 * same hover row as its built-in copy button.
 */
function SaveVariableButton({ nodeData }: { nodeData: NodeData }) {
  const supported = buildBodyExtractorPath(nodeData.path).supported;
  return (
    <span
      title={
        supported
          ? "Store this value as {{variables.name}} for later nodes"
          : "This value cannot be addressed by an extractor path"
      }
      className="jer-icon flex items-center"
    >
      <JsonTreeActionPill
        icon={<Variable className="h-3 w-3" aria-hidden="true" />}
        label={supported ? "Save as variable" : "Not savable"}
        muted={!supported}
      />
    </span>
  );
}

/**
 * Marks a value that is already stored, so the mapping stays visible in the
 * response itself rather than only in the settings tab. The chip removes the
 * variable it names.
 *
 * json-edit-react hands value nodes their rendered row via `originalNode` and
 * collection nodes their rendered children via `children` -- never both --
 * so this has to fall back between them to cover the whole-body save too.
 */
function ExtractedValueNode({
  nodeData,
  originalNode,
  children,
  componentProps,
}: CustomComponentProps<ExtractedChipNodeProps>) {
  const build = buildBodyExtractorPath(nodeData.path);
  const variableNames = build.supported
    ? (componentProps?.namesByPath.get(build.path) ?? [])
    : [];

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {originalNode ?? children}
      {variableNames.map((variableName) => (
        <button
          key={variableName}
          type="button"
          title={`Remove {{variables.${variableName}}}`}
          onClick={() => componentProps?.onRemove?.(variableName)}
          className="rounded-(--aw-radius-sm) bg-surface-hover px-1.5 py-px font-mono text-2xs leading-4 text-text-secondary transition-colors duration-chrome-fast ease-chrome hover:text-status-error"
        >
          {`{{${variableName}}}`}
        </button>
      ))}
    </span>
  );
}

interface PendingExtraction {
  readonly segments: ReadonlyArray<string | number>;
  readonly path: string;
  readonly valuePreview: string;
  readonly anchorRect: DOMRect;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function getCookieAttributeValue(
  attributes: Record<string, string | boolean>,
  attributeName: string,
): string | undefined {
  const entry = Object.entries(attributes).find(
    ([key]) => key.toLowerCase() === attributeName.toLowerCase(),
  );
  if (!entry) return undefined;

  const value = entry[1];
  if (typeof value === "string") return value;
  return value ? "true" : undefined;
}

function hasCookieAttribute(
  attributes: Record<string, string | boolean>,
  attributeName: string,
): boolean {
  const entry = Object.entries(attributes).find(
    ([key]) => key.toLowerCase() === attributeName.toLowerCase(),
  );
  if (!entry) return false;

  return entry[1] === true || entry[1] === "true" || entry[1] === "";
}

function formatCookieAttributes(
  attributes: Record<string, string | boolean>,
): string[] {
  return Object.entries(attributes)
    .filter(
      (entry): entry is [string, string | boolean] =>
        entry[1] !== undefined && entry[1] !== null,
    )
    .map(([key, value]) =>
      typeof value === "boolean" ? key : `${key}=${value}`,
    );
}

function getStructuredCookieRows(response: ApiResponse | null): CookieRow[] {
  if (!response?.cookies?.length) return [];

  return response.cookies.map((cookie) => {
    const row: CookieRow = {
      name: cookie.name,
      value: cookie.value,
      attributes: formatCookieAttributes(cookie.attributes),
      secure: hasCookieAttribute(cookie.attributes, "secure"),
      httpOnly: hasCookieAttribute(cookie.attributes, "httponly"),
    };

    const path = getCookieAttributeValue(cookie.attributes, "path");
    if (path !== undefined) row.path = path;

    const domain = getCookieAttributeValue(cookie.attributes, "domain");
    if (domain !== undefined) row.domain = domain;

    const expires = getCookieAttributeValue(cookie.attributes, "expires");
    if (expires !== undefined) row.expires = expires;

    const sameSite = getCookieAttributeValue(cookie.attributes, "samesite");
    if (sameSite !== undefined) row.sameSite = sameSite;

    return row;
  });
}

/** The runner keeps every Set-Cookie header, one per line. */
function splitSetCookieHeader(value: string): string[] {
  return value
    .split("\n")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function parseCookie(value: string): CookieRow | null {
  const [nameValue, ...attributePairs] = value
    .split(";")
    .map((part) => part.trim());
  if (!nameValue) return null;

  const separatorIndex = nameValue.indexOf("=");
  if (separatorIndex < 1) return null;

  const cookie: CookieRow = {
    name: nameValue.slice(0, separatorIndex),
    value: nameValue.slice(separatorIndex + 1),
    attributes: [],
    secure: false,
    httpOnly: false,
  };

  attributePairs.forEach((attributePair) => {
    const [rawKey, ...rawValueParts] = attributePair.split("=");
    const key = rawKey?.trim().toLowerCase();
    const attributeValue = rawValueParts.join("=").trim();
    if (rawKey) {
      cookie.attributes.push(
        rawValueParts.length > 0
          ? `${rawKey.trim()}=${attributeValue}`
          : rawKey.trim(),
      );
    }

    if (key === "secure") cookie.secure = true;
    if (key === "httponly") cookie.httpOnly = true;
    if (key === "samesite") cookie.sameSite = attributeValue;
    if (key === "path") cookie.path = attributeValue;
    if (key === "domain") cookie.domain = attributeValue;
    if (key === "expires") cookie.expires = attributeValue;
  });

  return cookie;
}

function getCookieRows(response: ApiResponse | null): CookieRow[] {
  if (!response) return [];

  const structuredCookieRows = getStructuredCookieRows(response);
  if (structuredCookieRows.length > 0) return structuredCookieRows;

  const setCookieHeader = getHeader(response.headers, "set-cookie");
  if (!setCookieHeader) return [];

  return splitSetCookieHeader(setCookieHeader)
    .map(parseCookie)
    .filter((cookie): cookie is CookieRow => cookie !== null);
}

function getImageSource(contentType: string, bodyText: string): string {
  if (bodyText.startsWith("data:")) return bodyText;
  return `data:${contentType || "image/*"};base64,${bodyText}`;
}

function getMetricRows(
  response: ApiResponse,
  metadata: NodeResultMetadata | undefined,
  bodyText: string,
  request: ResponseInspectorProps["request"],
) {
  const responseSizeBytes = metadata?.responseSizeBytes ?? byteLength(bodyText);
  const responseTimeMs = metadata?.responseTimeMs ?? response.responseTime;

  return [
    {
      label: "Response time",
      value: `${responseTimeMs} ms`,
      icon: ClockCardIcon,
    },
    {
      label: "Duration",
      value: `${response.responseTime} ms`,
      icon: GaugeCardIcon,
    },
    {
      label: "Request size",
      value: formatBytes(requestSize(request)),
      icon: NetworkCardIcon,
    },
    {
      label: "Response size",
      value: formatBytes(responseSizeBytes),
      icon: HardDriveDownloadCardIcon,
    },
  ];
}

export function ResponseInspector({
  response,
  metadata,
  rawBody,
  filterQuery = "",
  sentCookies,
  request,
  extractors,
  onAddExtractor,
  onRemoveExtractor,
}: ResponseInspectorProps) {
  const [activeTab, setActiveTab] = useState<ResponseInspectorTab>(() =>
    initialTab(response, metadata, request),
  );
  const [headerFilter, setHeaderFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const [pendingExtraction, setPendingExtraction] =
    useState<PendingExtraction | null>(null);

  const effectiveMetadata = getEffectiveMetadata(response, metadata);
  const contentType = getContentType(response, metadata);
  const bodyText = useMemo(
    () => stringifyBody(response?.body, rawBody),
    [response?.body, rawBody],
  );
  // Memoized: a new filter identity makes json-edit-react reset what the user
  // has expanded.
  const treeCollapse = useMemo(
    () => treeCollapseFilter(bodyText.length),
    [bodyText.length],
  );
  const cookieRows = useMemo(() => getCookieRows(response), [response]);
  const filteredHeaders = useMemo(() => {
    if (!response) return [];

    const normalizedFilter = headerFilter.trim().toLowerCase();
    return Object.entries(response.headers).filter(([key, value]) => {
      if (!normalizedFilter) return true;
      return (
        key.toLowerCase().includes(normalizedFilter) ||
        value.toLowerCase().includes(normalizedFilter)
      );
    });
  }, [headerFilter, response]);

  const extractorNamesByPath = useMemo(() => {
    const namesByPath = new Map<string, string[]>();
    Object.entries(extractors ?? {}).forEach(([variableName, path]) => {
      const names = namesByPath.get(path);
      if (names) names.push(variableName);
      else namesByPath.set(path, [variableName]);
    });
    return namesByPath;
  }, [extractors]);

  const removeExtractor = useMemo(
    () =>
      onRemoveExtractor
        ? (variableName: string) => {
            const previousPath = extractors?.[variableName];
            onRemoveExtractor(variableName);
            toast(`Removed {{variables.${variableName}}}`, {
              ...(previousPath && onAddExtractor
                ? {
                    action: {
                      label: "Undo",
                      onClick: () => onAddExtractor(variableName, previousPath),
                    },
                  }
                : {}),
            });
          }
        : undefined,
    [extractors, onAddExtractor, onRemoveExtractor],
  );

  const treeCustomNodes = useMemo<
    CustomNodeDefinition<ExtractedChipNodeProps>[]
  >(() => {
    if (extractorNamesByPath.size === 0) return [];

    const chipProps: ExtractedChipNodeProps = {
      namesByPath: extractorNamesByPath,
      onRemove: removeExtractor,
    };

    return [
      {
        condition: (nodeData) => {
          const build = buildBodyExtractorPath(nodeData.path);
          return build.supported && extractorNamesByPath.has(build.path);
        },
        component: ExtractedValueNode,
        componentProps: chipProps,
        passOriginalNode: true,
        showOnView: true,
        showOnEdit: false,
        showEditTools: true,
        showInTypeSelector: false,
      },
    ];
  }, [extractorNamesByPath, removeExtractor]);

  const treeCustomButtons = useMemo<
    NonNullable<JsonEditorProps["customButtons"]>
  >(() => {
    const buttons: NonNullable<JsonEditorProps["customButtons"]> = [
      JSON_TREE_COPY_BUTTON,
    ];
    if (!onAddExtractor) return buttons;

    return [
      ...buttons,
      {
        Element: SaveVariableButton,
        onClick: (nodeData: NodeData, event: ReactMouseEvent) => {
          const build = buildBodyExtractorPath(nodeData.path);
          if (!build.supported) {
            toast.error("Cannot save this value", {
              description: build.reason,
            });
            return;
          }

          setPendingExtraction({
            segments: [...nodeData.path],
            path: build.path,
            valuePreview: previewValue(nodeData.value, VALUE_PREVIEW_LIMIT),
            anchorRect: event.currentTarget.getBoundingClientRect(),
          });
        },
      },
    ];
  }, [onAddExtractor]);

  const saveVariable = (variableName: string) => {
    if (!pendingExtraction || !onAddExtractor) return;

    const replacedPath = extractors?.[variableName];
    onAddExtractor(variableName, pendingExtraction.path);
    setPendingExtraction(null);
    toast.success(`Saved {{variables.${variableName}}}`, {
      description: pendingExtraction.path,
      action: {
        label: "Undo",
        onClick: () => {
          if (replacedPath) onAddExtractor(variableName, replacedPath);
          else onRemoveExtractor?.(variableName);
        },
      },
    });
  };

  if (!response) {
    return (
      <Card title="Response inspector" icon={EyeCardIcon} headingLevel={3}>
        <EmptyState
          icon={
            <Gauge className="h-8 w-8 text-text-muted" strokeWidth={1.75} />
          }
          title="No response captured yet"
          description="Run this HTTP node and select a completed execution to inspect headers, body, cookies, and timing details."
          className="min-h-40 py-8"
        />
      </Card>
    );
  }

  const bodyFormat = effectiveMetadata?.bodyFormat;
  // The tree is fed the unfiltered body and json-edit-react hides the
  // non-matching rows itself, so every node keeps its real path -- filtering the
  // data first would renumber array elements under the user's feet and produce
  // extractor paths pointing at the wrong item.
  const treeData = (response.body ?? null) as JsonEditorProps["data"];
  // json-edit-react's search never expands a collapsed ancestor, so a match
  // inside a size-collapsed collection would stay hidden: while filtering,
  // nothing is collapsed and only matching rows mount. The editor applies
  // `searchText` after a debounce but a new `collapse` at once, which would
  // briefly mount the whole unfiltered body; remounting when filtering starts
  // or stops applies both in the same first render instead.
  const searching = filterQuery !== "";
  const treeKey = searching ? "search" : "browse";
  const treeProps = {
    searchText: filterQuery,
    searchFilter: "all",
    collapse: searching ? false : treeCollapse,
    // The library caps the tree at 600px; it fills its well instead.
    maxWidth: "none",
  } as const;
  const metricRows = getMetricRows(
    response,
    effectiveMetadata,
    bodyText,
    request,
  );
  const { tabs, shownTab, panelName, requestPanel } = tabsFor(
    activeTab,
    request,
  );
  const showJsonPreview = isJsonContent(contentType, response.body, bodyFormat);
  const showHtmlPreview = isHtmlContent(contentType, bodyFormat);
  const showImagePreview = isImageContent(contentType, bodyFormat);
  const showTextPreview = isTextContent(contentType, bodyFormat);
  const showBinaryPreview = isBinaryContent(contentType, bodyFormat);

  const handleCopyBody = async (): Promise<void> => {
    await navigator.clipboard.writeText(bodyText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const renderHeaders = () => (
    <div className="space-y-4">
      <Card
        title={`Headers (${filteredHeaders.length})`}
        icon={ListFilterCardIcon}
        headingLevel={3}
      >
        <div className="space-y-3">
          <Input
            size="sm"
            value={headerFilter}
            onChange={(event) => setHeaderFilter(event.target.value)}
            placeholder="Filter headers by name or value"
            aria-label="Filter response headers"
          />

          <NameValueTable
            rows={filteredHeaders}
            empty="No headers match the current filter."
          />
        </div>
      </Card>
    </div>
  );

  const renderSentCookies = (cookies: readonly SentCookie[]) => (
    <Card
      title={`Sent cookies (${cookies.length})`}
      icon={SendCardIcon}
      headingLevel={3}
    >
      {cookies.length === 0 ? (
        <EmptyState
          icon={
            <Cookie className="h-6 w-6 text-text-muted" strokeWidth={1.75} />
          }
          title="No cookies were sent"
          description="Neither the cookie jar nor this request's own cookies applied to this URL."
          className="py-4"
        />
      ) : (
        <ul className="flex flex-wrap gap-2">
          {cookies.map((cookie) => (
            <li
              key={cookie.name}
              className="inline-flex items-center gap-1.5 rounded-(--aw-radius-sm) bg-well py-1 pr-1 pl-2"
            >
              <span className="font-mono text-xs font-semibold text-text-primary">
                {cookie.name}
              </span>
              <Badge
                variant={SENT_COOKIE_SOURCES[cookie.source].variant}
                size="xs"
                title={SENT_COOKIE_SOURCES[cookie.source].description}
              >
                {SENT_COOKIE_SOURCES[cookie.source].label}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  const renderCookies = () => (
    <div className="space-y-4">
      {sentCookies !== undefined && renderSentCookies(sentCookies)}
      <Card
        title={`Received cookies (${cookieRows.length})`}
        icon={CookieCardIcon}
        headingLevel={3}
      >
        <div className="overflow-auto rounded-(--aw-radius-md)">
          <table className="min-w-full divide-y divide-border text-body">
            <thead className="bg-surface-overlay text-left text-xs text-text-secondary">
              <tr>
                <th className="px-3 py-2 font-semibold">Name</th>
                <th className="px-3 py-2 font-semibold">Value</th>
                <th className="px-3 py-2 font-semibold">Attributes</th>
                <th className="px-3 py-2 font-semibold">Path</th>
                <th className="px-3 py-2 font-semibold">Domain</th>
                <th className="px-3 py-2 font-semibold">Expires</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-text-primary">
              {cookieRows.map((cookieRow) => (
                <tr
                  key={`${cookieRow.name}-${cookieRow.domain ?? ""}-${cookieRow.path ?? ""}`}
                >
                  <td className="px-3 py-2 align-top font-mono text-xs font-semibold text-text-primary truncate max-w-[150px]">
                    {cookieRow.name}
                  </td>
                  <td className="px-3 py-2 align-top font-mono text-xs break-all">
                    {cookieRow.value}
                  </td>
                  <td className="px-3 py-2 align-top">
                    <div className="flex flex-wrap gap-1.5">
                      {cookieRow.attributes.map((attribute) => (
                        <Badge
                          key={`${cookieRow.name}-${attribute}`}
                          variant="secondary"
                          size="xs"
                        >
                          {attribute}
                        </Badge>
                      ))}
                      {cookieRow.attributes.length === 0 && (
                        <span className="text-xs text-text-secondary">
                          None
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 align-top font-mono text-xs truncate max-w-[100px]">
                    {cookieRow.path ?? "--"}
                  </td>
                  <td className="px-3 py-2 align-top font-mono text-xs truncate max-w-[150px]">
                    {cookieRow.domain ?? "--"}
                  </td>
                  <td className="px-3 py-2 align-top font-mono text-xs truncate max-w-[150px]">
                    {cookieRow.expires ?? "--"}
                  </td>
                </tr>
              ))}
              {cookieRows.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-3 py-6 text-center text-body text-text-secondary"
                  >
                    No cookies were returned.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );

  const renderPreview = () => {
    if (showJsonPreview) {
      return (
        <Card
          title="JSON preview"
          icon={BracesCardIcon}
          headingLevel={3}
          className="flex min-h-0 flex-col *:last:min-h-0 *:last:flex-1"
        >
          <div
            className={`h-full overflow-auto rounded-(--aw-radius-md) bg-well p-3 shadow-inset ${JSON_TREE_LAYOUT}`}
          >
            <JsonViewer
              key={treeKey}
              data={treeData}
              showCollectionCount={true}
              showClipboardButton={false}
              customButtons={PREVIEW_TREE_CUSTOM_BUTTONS}
              rootName="body"
              {...treeProps}
              theme={JSON_EDITOR_THEME}
            />
          </div>
        </Card>
      );
    }

    if (showHtmlPreview) {
      return (
        <Card title="HTML preview" icon={EyeCardIcon} headingLevel={3}>
          {/* ponytail: empty sandbox = fully inert (no scripts, no same-origin). Previewing an
              untrusted API response must never execute its scripts. Do not re-add allow-scripts. */}
          <div className="rounded-(--aw-radius-md) bg-well p-1 shadow-inset">
            <iframe
              title="Response HTML preview"
              srcDoc={bodyText}
              sandbox=""
              className="h-96 w-full rounded-(--aw-radius-sm) bg-surface-raised"
            />
          </div>
        </Card>
      );
    }

    if (showImagePreview) {
      return (
        <Card title="Image preview" icon={EyeCardIcon} headingLevel={3}>
          <div className="flex min-h-64 items-center justify-center rounded-(--aw-radius-md) bg-well p-4 shadow-inset">
            <img
              src={getImageSource(contentType, bodyText)}
              alt="Response preview"
              className="max-h-96 max-w-full object-contain"
            />
          </div>
        </Card>
      );
    }

    if (showTextPreview && !showBinaryPreview) {
      return (
        <Card title="Text preview" icon={FileCodeCardIcon} headingLevel={3}>
          <pre className="max-h-96 overflow-auto rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs text-text-primary whitespace-pre-wrap wrap-break-word shadow-inset">
            {bodyText}
          </pre>
        </Card>
      );
    }

    return (
      <Card
        title="Binary preview"
        icon={HardDriveDownloadCardIcon}
        headingLevel={3}
      >
        <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-(--aw-radius-md) bg-well p-6 text-center shadow-inset">
          <HardDriveDownload className="h-8 w-8 text-text-secondary" />
          <p className="text-body font-medium text-text-primary">
            Binary content -- download to view
          </p>
          <p className="text-xs text-text-secondary">
            Preview is disabled for non-text response bodies.
          </p>
        </div>
      </Card>
    );
  };

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={httpStatusVariant(response.status)} size="sm">
            {response.status}
          </Badge>
          {contentType && (
            <Badge variant="secondary" size="sm">
              {contentType}
            </Badge>
          )}
          <Badge variant="secondary" size="sm" className="tabular-nums">
            <Clock className="mr-1 h-3 w-3" />
            {effectiveMetadata?.responseTimeMs ?? response.responseTime} ms
          </Badge>
          {effectiveMetadata?.redirectCount !== undefined &&
            effectiveMetadata.redirectCount > 0 && (
              <Badge variant="secondary" size="sm">
                {effectiveMetadata.redirectCount} redirects
              </Badge>
            )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setActiveTab(initialTab(response, metadata, request))}
        >
          Auto tab
        </Button>
      </div>

      <PanelTabs
        textOnly
        tabs={tabs}
        activeTab={shownTab}
        onTabChange={(key) => setActiveTab(key as ResponseInspectorTab)}
      />

      <div
        id={`panel-tab-${shownTab}`}
        role="tabpanel"
        className="flex flex-1 min-h-0 flex-col gap-4"
        aria-label={panelName}
      >
        {requestPanel}
        {shownTab === "tree" && (
          <Card
            title="Response body tree"
            icon={BracesCardIcon}
            headingLevel={3}
            {...(onAddExtractor
              ? {
                  headerActions: (
                    <span className="flex items-center gap-1.5 text-2xs text-text-secondary">
                      <Variable
                        className="h-3.5 w-3.5 text-text-secondary"
                        aria-hidden="true"
                      />
                      Hover any value to copy it or save it as a variable
                    </span>
                  ),
                }
              : {})}
            className="flex min-h-0 flex-col *:last:min-h-0 *:last:flex-1"
          >
            <div
              className={`h-full overflow-auto rounded-(--aw-radius-md) bg-well p-3 shadow-inset ${JSON_TREE_ACTION_RESET} ${JSON_TREE_LAYOUT}`}
            >
              <JsonViewer
                key={treeKey}
                data={treeData}
                showCollectionCount={true}
                showClipboardButton={false}
                rootName="body"
                {...treeProps}
                customButtons={treeCustomButtons}
                customNodeDefinitions={
                  // The library's prop widens every definition to
                  // `Record<string, any>` custom props; ours are typed.
                  treeCustomNodes as unknown as NonNullable<
                    JsonEditorProps["customNodeDefinitions"]
                  >
                }
                theme={JSON_EDITOR_THEME}
              />
            </div>
          </Card>
        )}

        {activeTab === "raw" && (
          <Card
            title="Raw body"
            icon={FileCodeCardIcon}
            headingLevel={3}
            className="flex min-h-0 flex-col *:last:min-h-0 *:last:flex-1"
            headerActions={
              <IconButton
                tooltip={copied ? "Copied" : "Copy raw body"}
                size="sm"
                onClick={() => void handleCopyBody()}
              >
                <Copy className="h-4 w-4" />
              </IconButton>
            }
          >
            <pre className="h-full overflow-auto rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs text-text-primary whitespace-pre-wrap wrap-break-word shadow-inset">
              {bodyText}
            </pre>
          </Card>
        )}

        {activeTab === "headers" && renderHeaders()}
        {activeTab === "cookies" && renderCookies()}
        {activeTab === "preview" && renderPreview()}
        {activeTab === "timing" && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {metricRows.map((metricRow) => {
              const Icon = metricRow.icon;
              return (
                <Card
                  key={metricRow.label}
                  title={metricRow.label}
                  icon={Icon}
                  headingLevel={3}
                >
                  <p className="font-mono text-heading font-semibold text-text-primary truncate">
                    {metricRow.value}
                  </p>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {pendingExtraction && onAddExtractor && (
        <SaveVariablePopover
          anchorRect={pendingExtraction.anchorRect}
          path={pendingExtraction.path}
          valuePreview={pendingExtraction.valuePreview}
          initialName={suggestVariableName(
            pendingExtraction.segments,
            Object.keys(extractors ?? {}),
          )}
          existingNames={Object.keys(extractors ?? {})}
          onSave={saveVariable}
          onCancel={() => setPendingExtraction(null)}
        />
      )}
    </div>
  );
}
