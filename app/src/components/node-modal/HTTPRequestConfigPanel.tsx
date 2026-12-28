import {
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
} from "react";
import {
  Copy,
  Eye,
  EyeOff,
  File,
  FilePlus2,
  FileText,
  KeyRound,
  Link2,
  Plus,
  Puzzle,
  Repeat,
  ShieldCheck,
  Trash2,
  Type,
} from "lucide-react";
import { toast } from "sonner";
import { resolveExtractorPath } from "@shared/extractors/extractorPath";
import ButtonSelect from "../ButtonSelect";
import FileUploadSection from "../FileUploadSection";
import { offers } from "../../utils/offers";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { IconSwitch } from "../atoms/IconSwitch";
import { Input } from "../atoms/Input";
import {
  TemplateInput,
  useTemplateAutocomplete,
} from "../molecules/TemplateAutocomplete";
import { TextArea } from "../atoms/TextArea";
import { Toggle } from "../atoms/Toggle";
import { BeautifyButton } from "../molecules/BeautifyButton";
import { Card } from "../molecules/Card";
import { EmptyState } from "../molecules/EmptyState";
import { ExtractorForm } from "../molecules/ExtractorForm";
import { FormField } from "../molecules/FormField";
import { KeyValueEditor } from "../molecules/KeyValueEditor";
import { Notice } from "../molecules/Notice";
import { SettingRow } from "../molecules/SettingRow";
import { SwitchRow } from "../molecules/SwitchRow";
import { useTemplateSuggestions } from "../../hooks/useTemplateSuggestions";
import { labelledOptions } from "../../utils/labelledOptions";
import { patchAt, removeAt } from "../../utils/listEdits";
import { MONACO_THEME } from "../../utils/monacoTheme";
import {
  registerTemplateCompletion,
  setTemplateCompletionSuggestions,
} from "../../utils/monacoTemplateCompletion";
import { previewValue } from "../../utils/previewValue";
import { AssertionRulesEditor } from "../molecules/AssertionRulesEditor";
import { tryFormatJson } from "../../utils/jsonFormat";
import { createCardIcon } from "./createCardIcon";
import { KeyValueCard } from "./KeyValueCard";
import { normalizeHttpRequestConfig } from "./httpRequestConfigCompat";
import { OAuth2AuthFields } from "./OAuth2AuthFields";
import { AwsSigV4AuthFields } from "./AwsSigV4AuthFields";
import { DigestAuthFields } from "./DigestAuthFields";
import { JwtAuthFields } from "./JwtAuthFields";
import { HttpScriptsEditor } from "./HttpScriptsEditor";
import { GraphqlBodyEditor } from "./GraphqlBodyEditor";
import { JsonrpcBodyEditor } from "./JsonrpcBodyEditor";
import { SoapBodyEditor } from "./SoapBodyEditor";
import { loadMonaco, MonacoEditor } from "./lazyMonaco";
import type {
  AuthConfig,
  FileUpload,
  FormDataEntry,
  HTTPRequestBodyType,
  HTTPRequestConfigPanelProps,
  KeyValuePair,
  NodeModalHTTPRequestConfig,
  NodeModalHttpRetryConfig,
  SelectOption,
  UrlEncodedEntry,
} from "../../types";
import type { ContractMode } from "@shared/types/ContractMode";
import { Segmented } from "../molecules/Segmented";

/**
 * The error edge of a well holding Monaco: an outer ring. FIELD_ERROR_CLASS is
 * an inset ring, which Monaco's opaque canvas paints over.
 */
const MONACO_WELL_ERROR_CLASS = "ring-1 ring-status-error";

const AUTH_OPTIONS: SelectOption[] = labelledOptions({
  none: "None",
  bearer: "Bearer token",
  basic: "Basic auth",
  apiKey: "API key",
  oauth2: "OAuth 2.0",
  awsSigV4: "AWS Signature V4",
  digest: "Digest",
  jwt: "JWT Bearer",
});

function SecretRevealInput({
  value,
  onValueChange,
  placeholder,
  className,
  label,
}: {
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  label: string;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div className="flex gap-2">
      <TemplateInput
        type={revealed ? "text" : "password"}
        value={value}
        onValueChange={onValueChange}
        placeholder={placeholder}
        className={className}
      />
      <IconButton
        tooltip={`${revealed ? "Hide" : "Show"} ${label}`}
        variant="secondary"
        onClick={() => setRevealed((shown) => !shown)}
      >
        {revealed ? (
          <EyeOff className="h-4 w-4" />
        ) : (
          <Eye className="h-4 w-4" />
        )}
      </IconButton>
    </div>
  );
}

function BearerAuthFields({
  auth,
  updateAuth,
}: {
  auth: AuthConfig;
  updateAuth: (patch: Partial<AuthConfig>) => void;
}) {
  return (
    <FormField label="Bearer token">
      <SecretRevealInput
        label="token"
        value={auth.bearer?.token || ""}
        onValueChange={(token) => updateAuth({ bearer: { token } })}
        placeholder="{{secrets.API_TOKEN}}"
        className="font-mono"
      />
    </FormField>
  );
}

function BasicAuthFields({
  auth,
  updateAuth,
}: {
  auth: AuthConfig;
  updateAuth: (patch: Partial<AuthConfig>) => void;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <FormField label="Username">
        <TemplateInput
          value={auth.basic?.username || ""}
          onValueChange={(username) =>
            updateAuth({
              basic: { username, password: auth.basic?.password || "" },
            })
          }
        />
      </FormField>
      <FormField label="Password">
        <SecretRevealInput
          label="password"
          value={auth.basic?.password || ""}
          onValueChange={(password) =>
            updateAuth({
              basic: { username: auth.basic?.username || "", password },
            })
          }
        />
      </FormField>
    </div>
  );
}

function ApiKeyAuthFields({
  auth,
  updateAuth,
}: {
  auth: AuthConfig;
  updateAuth: (patch: Partial<AuthConfig>) => void;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto]">
      <FormField label="Key name">
        <Input
          value={auth.apiKey?.key || ""}
          onChange={(event) =>
            updateAuth({
              apiKey: {
                key: event.target.value,
                value: auth.apiKey?.value || "",
                addTo: auth.apiKey?.addTo || "header",
              },
            })
          }
          placeholder="X-API-Key"
        />
      </FormField>
      <FormField label="Value">
        <TemplateInput
          value={auth.apiKey?.value || ""}
          onValueChange={(value) =>
            updateAuth({
              apiKey: {
                key: auth.apiKey?.key || "",
                value,
                addTo: auth.apiKey?.addTo || "header",
              },
            })
          }
          placeholder="{{secrets.API_KEY}}"
          className="font-mono"
        />
      </FormField>
      <FormField label="Add to">
        <div className="flex h-10 items-center gap-2">
          <span className="text-xs text-text-secondary">Query</span>
          <IconSwitch
            checked={(auth.apiKey?.addTo || "header") === "header"}
            aria-label="Add to"
            onCheckedChange={(checked) =>
              updateAuth({
                apiKey: {
                  key: auth.apiKey?.key || "",
                  value: auth.apiKey?.value || "",
                  addTo: checked ? "header" : "query",
                },
              })
            }
            checkedIcon={<KeyRound className="h-3 w-3" />}
            uncheckedIcon={<Link2 className="h-3 w-3" />}
            checkedLabel="Header"
            uncheckedLabel="Query"
          />
          <span className="text-xs text-text-secondary">Header</span>
        </div>
      </FormField>
    </div>
  );
}

const BODY_TYPES: SelectOption[] = labelledOptions({
  none: "None",
  json: "JSON",
  raw: "Raw",
  "form-data": "Form-data",
  "x-www-form-urlencoded": "x-www-form-urlencoded",
  binary: "Binary",
  graphql: "GraphQL",
  jsonrpc: "JSON-RPC",
  soap: "SOAP",
});

function JsonBodyEditor({
  draftConfig,
  error,
  updateConfig,
}: {
  draftConfig: NodeModalHTTPRequestConfig;
  error: string | undefined;
  updateConfig: (patch: Partial<NodeModalHTTPRequestConfig>) => void;
}) {
  return (
    <FormField label="JSON body">
      <div
        className={[
          "overflow-hidden rounded-(--aw-radius-md) bg-well shadow-inset",
          error ? MONACO_WELL_ERROR_CLASS : "",
        ].join(" ")}
      >
        <div className="flex items-center justify-end px-2 py-1">
          <BeautifyButton
            value={draftConfig.body || ""}
            onChange={(body) => updateConfig({ body })}
          />
        </div>
        <Suspense
          fallback={
            <div className="flex h-96 items-center justify-center text-body text-text-secondary">
              Loading editor…
            </div>
          }
        >
          <MonacoEditor
            height="384px"
            language="json"
            theme={MONACO_THEME}
            value={draftConfig.body || ""}
            onChange={(body) => updateConfig({ body: body || "" })}
            beforeMount={registerTemplateCompletion}
            options={{
              minimap: { enabled: false },
              fontFamily: "JetBrains Mono",
              scrollBeyondLastLine: false,
              // A body's references are typed inside strings, where
              // Monaco offers nothing unless asked.
              quickSuggestions: {
                other: true,
                comments: false,
                strings: true,
              },
              // The editor sits in an `overflow-hidden` box, so the
              // suggest widget is cut off at the last line — exactly
              // where a body's references get typed. This moves it to a
              // fixed container on the body, out of that box.
              fixedOverflowWidgets: true,
              // Monaco 0.55's default text input path (Chromium's
              // EditContext API) drops keystrokes — reliably the space bar —
              // in this Electron build. Falls back to the older hidden-
              // textarea input path, which doesn't have that bug.
              editContext: false,
              ariaLabel: "JSON body",
            }}
          />
        </Suspense>
      </div>
      {error !== undefined && (
        <div className="pt-2">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </FormField>
  );
}

const FileTextCardIcon = createCardIcon(FileText);
const KeyRoundCardIcon = createCardIcon(KeyRound);
const Link2CardIcon = createCardIcon(Link2);
const PuzzleCardIcon = createCardIcon(Puzzle);
const RepeatCardIcon = createCardIcon(Repeat);
const ShieldCheckCardIcon = createCardIcon(ShieldCheck);
const TypeCardIcon = createCardIcon(Type);

function buildPreviewUrl(url: string, pairs: KeyValuePair[]): string {
  const activePairs = pairs.filter((pair) => pair.key.trim());
  if (activePairs.length === 0)
    return url || "https://api.example.com/resource";
  const query = activePairs
    .map(
      (pair) =>
        `${encodeURIComponent(pair.key)}=${encodeURIComponent(pair.value)}`,
    )
    .join("&");
  const separator = url.includes("?") ? "&" : "?";
  return `${url || "https://api.example.com/resource"}${separator}${query}`;
}

function HighlightedTemplateText({ value }: { value: string }) {
  const parts = value.split(/({{[^}]+}})/g);
  return (
    <span className="font-mono text-xs break-all text-text-secondary">
      {parts.map((part, index) =>
        part.startsWith("{{") && part.endsWith("}}") ? (
          <Badge
            key={`${part}-${index}`}
            variant="secondary"
            className="font-mono"
          >
            {part}
          </Badge>
        ) : (
          part
        ),
      )}
    </span>
  );
}

const EXTRACTOR_PREVIEW_LIMIT = 40;

/**
 * One stored variable. Resolving the path against the node's last result turns
 * the row into a live check -- a path that no longer matches the API says so
 * here instead of failing silently on the next run.
 */
function ExtractorRow({
  variableName,
  responsePath,
  lastResult,
  onRemove,
}: {
  variableName: string;
  responsePath: string;
  lastResult?: Record<string, unknown>;
  onRemove: () => void;
}) {
  const resolution =
    typeof lastResult === "object" &&
    lastResult !== null &&
    "response" in lastResult
      ? resolveExtractorPath(lastResult, responsePath)
      : undefined;

  const copyReference = async () => {
    await navigator.clipboard.writeText(`{{variables.${variableName}}}`);
    toast.success(`Copied {{variables.${variableName}}}`);
  };

  return (
    <div className="rounded-(--aw-radius-md) bg-well px-3 py-2 shadow-inset">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)_auto_auto] items-center gap-2">
        <code className="truncate text-xs font-medium text-text-primary">
          {variableName}
        </code>
        <span className="text-text-muted">&larr;</span>
        <code className="truncate text-xs text-text-secondary">
          {responsePath}
        </code>
        <IconButton
          tooltip={`Copy {{variables.${variableName}}}`}
          size="xs"
          variant="ghost"
          onClick={() => void copyReference()}
        >
          <Copy className="h-4 w-4" />
        </IconButton>
        <IconButton
          tooltip={`Remove ${variableName}`}
          size="xs"
          variant="error"
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" />
        </IconButton>
      </div>
      {resolution && (
        <p className="mt-1 truncate font-mono text-2xs">
          {resolution.failureReason === null ? (
            <span className="text-status-success">
              Last response:{" "}
              {previewValue(resolution.value, EXTRACTOR_PREVIEW_LIMIT)}
            </span>
          ) : (
            <span
              className={
                resolution.failureReason === "invalid-path"
                  ? "text-status-error"
                  : "text-status-warning"
              }
            >
              {resolution.failureReason === "invalid-path"
                ? "Invalid path expression"
                : resolution.failureReason === "path-missing"
                  ? "Not found in the last response"
                  : "The last response had a different shape at this path"}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

const DEFAULT_RETRY: NodeModalHttpRetryConfig = {
  maxAttempts: 5,
  intervalMs: 2000,
};

const CONTRACT_OPTIONS: SelectOption[] = [
  { label: "Default (fail for imported endpoints)", value: "default" },
  { label: "Off", value: "off" },
  { label: "Warn", value: "warn" },
  { label: "Fail", value: "fail" },
];

/**
 * The contract check mode: how strictly a response must match the
 * `responseSchemas` the spec attached. "Default" is the node-level default
 * (fail for OpenAPI-imported endpoints, off otherwise).
 */
function ContractSettings({
  contract,
  onChange,
}: {
  contract: ContractMode | undefined;
  onChange: (contract: ContractMode | undefined) => void;
}) {
  return (
    <Card title="Contract check" icon={ShieldCheckCardIcon} headingLevel={3}>
      <p className="mb-3 text-xs text-text-secondary">
        Validate each response against the schema for its status (the exact
        code, then its class such as 2XX, then default). A status the spec does
        not declare is itself a violation. Warn records violations without
        failing the request.
      </p>
      <FormField label="Mode">
        <ButtonSelect
          label="Mode"
          options={CONTRACT_OPTIONS}
          value={contract ?? "default"}
          onChange={(next) =>
            onChange(next === "default" ? undefined : (next as ContractMode))
          }
        />
      </FormField>
    </Card>
  );
}

/**
 * The response body schemas OpenAPI import attached, by status. They are
 * checked when the node's contract mode is on; a status can be dropped here,
 * and a schema edited in the workflow's JSON.
 */
function ResponseSchemaSettings({
  schemas,
  onChange,
}: {
  schemas: NonNullable<NodeModalHTTPRequestConfig["responseSchemas"]>;
  onChange: (schemas: NodeModalHTTPRequestConfig["responseSchemas"]) => void;
}) {
  const keys = Object.keys(schemas);
  const remove = (key: string) => {
    const rest = Object.fromEntries(
      Object.entries(schemas).filter(([status]) => status !== key),
    );
    onChange(Object.keys(rest).length > 0 ? rest : undefined);
  };
  return (
    <Card
      title="Response schemas"
      icon={ShieldCheckCardIcon}
      flush
      headingLevel={3}
    >
      <p className="mb-2 px-4 text-xs text-text-secondary">
        The response body must match the JSON Schema for its status code (the
        exact code, then its class such as 2XX, then default). Whether a
        mismatch fails the request is set by the Contract check mode; a status
        not listed is itself a violation when the contract is on.
      </p>
      <ul className="divide-y divide-border border-t border-border">
        {keys.map((key) => (
          <li
            key={key}
            className="flex items-center justify-between gap-2 px-4 py-2"
          >
            <span className="font-mono text-body text-text-primary">
              Status {key}
            </span>
            <Button
              variant="ghost"
              intent="error"
              size="xs"
              aria-label={`Remove status ${key} schema`}
              onClick={() => remove(key)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * Send the request again: poll until the "until" rules pass, or, with none,
 * ride out network errors and 5xx responses. A workflow has no loops, so this
 * is where polling lives.
 */
function RetrySettings({
  retry,
  onChange,
}: {
  retry: NodeModalHttpRetryConfig | undefined;
  onChange: (retry: NodeModalHttpRetryConfig | undefined) => void;
}) {
  const update = (patch: Partial<NodeModalHttpRetryConfig>) =>
    onChange({ ...(retry ?? DEFAULT_RETRY), ...patch });
  const exponential = retry?.backoff === "exponential";
  return (
    <Card
      title="Retry"
      icon={RepeatCardIcon}
      className="overflow-visible"
      flush
      headingLevel={3}
    >
      <SwitchRow
        title="Retry this request"
        description="Poll an async API until it reports done, or retry network errors and 5xx responses."
        checked={retry !== undefined}
        onChange={(checked) => onChange(checked ? DEFAULT_RETRY : undefined)}
      />
      {retry && (
        <div className="space-y-4 px-4 pt-1 pb-3">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField
              label="Max attempts"
              hint="Every request counts, the first included. 1 to 100."
            >
              <Input
                type="number"
                min={1}
                max={100}
                value={retry.maxAttempts}
                onChange={(event) =>
                  update({ maxAttempts: Number(event.target.value) || 1 })
                }
              />
            </FormField>
            <FormField
              label="Interval"
              hint="Milliseconds to wait between attempts."
            >
              <Input
                type="number"
                min={0}
                value={retry.intervalMs}
                onChange={(event) =>
                  update({ intervalMs: Number(event.target.value) || 0 })
                }
              />
            </FormField>
            <FormField
              label="Backoff"
              hint="Exponential doubles the wait after each attempt."
            >
              <Segmented
                ariaLabel="Backoff"
                options={[
                  { value: "fixed", label: "Fixed" },
                  { value: "exponential", label: "Exponential" },
                ]}
                value={retry.backoff ?? "fixed"}
                onChange={(backoff) => update({ backoff })}
              />
            </FormField>
            {exponential && (
              <FormField
                label="Max interval"
                hint="Milliseconds; the longest a single wait may grow to."
              >
                <Input
                  type="number"
                  min={1}
                  value={retry.maxIntervalMs ?? ""}
                  placeholder="No cap"
                  onChange={(event) =>
                    update({ maxIntervalMs: Number(event.target.value) || 0 })
                  }
                />
              </FormField>
            )}
          </div>
          <FormField
            label="Until"
            hint="Stop once every rule passes against this request's response. With no rules, only network errors, timeouts and 5xx responses are retried. Whether the final response passes is still decided by the 2xx rule or Expected status."
          >
            <AssertionRulesEditor
              rules={retry.until ?? []}
              responseLabel="This response"
              onChange={(until) => update({ until })}
            />
          </FormField>
        </div>
      )}
    </Card>
  );
}

function validateJson(value: string): string | undefined {
  if (!value.trim()) return undefined;
  try {
    JSON.parse(value) as unknown;
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid JSON";
  }
}

function formatExpectedStatus(value: number | number[] | undefined): string {
  if (value === undefined) return "";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/**
 * Parses a comma/space-separated list of status codes.
 * `undefined` = field cleared (no expectedStatus configured).
 * `null` = does not parse yet (still being typed, or out of 100-599) — the
 * caller leaves the config untouched rather than clobbering it mid-keystroke.
 */
function parseExpectedStatusInput(
  text: string,
): number | number[] | undefined | null {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
  if (tokens.some((token) => !/^\d+$/.test(token))) return null;
  const codes = tokens.map(Number);
  if (codes.some((code) => !Number.isInteger(code) || code < 100 || code > 599))
    return null;
  return codes.length === 1 ? codes[0]! : codes;
}

export function HTTPRequestConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab,
  config,
  onConfigChange,
  lastResult,
}: HTTPRequestConfigPanelProps) {
  const [draftConfig, setDraftConfig] = useState<NodeModalHTTPRequestConfig>(
    () => normalizeHttpRequestConfig(config ?? initialConfig),
  );
  const [showManualExtractorForm, setShowManualExtractorForm] = useState(
    () => Object.keys((config ?? initialConfig).extractors ?? {}).length === 0,
  );
  const [expectedStatusText, setExpectedStatusText] = useState(() =>
    formatExpectedStatus(
      normalizeHttpRequestConfig(config ?? initialConfig).expectedStatus,
    ),
  );

  // Only `initialConfig` (the node's saved config) means "a different node is
  // now open, reset the draft." `config` is this panel's own edits echoed
  // back down through NodeModal's mirrored state — reacting to it too re-syncs
  // the draft from a round-tripped copy of itself on every keystroke, fighting
  // the controlled Monaco editor for the body field (dropped/laggy typing).
  useEffect(() => {
    const normalized = normalizeHttpRequestConfig(initialConfig);
    setDraftConfig(normalized);
    setExpectedStatusText(formatExpectedStatus(normalized.expectedStatus));
  }, [initialConfig]);

  useEffect(() => {
    void loadMonaco();
  }, []);

  // Monaco's completion providers live on a global registry, not on an editor,
  // so the JSON body's `{{…}}` list is handed over rather than passed down.
  const templateSuggestions = useTemplateSuggestions();
  useEffect(() => {
    setTemplateCompletionSuggestions(templateSuggestions);
  }, [templateSuggestions]);

  // Present the JSON body formatted however it got here — hand-typed, imported
  // from cURL/HAR/Postman, or written by an agent over MCP — so it stops
  // showing up as one unreadable line. Runs on modal open and on switching the
  // body type to JSON; invalid JSON (e.g. a bare `{{template}}`) is left alone,
  // and nothing is persisted unless the user saves.
  useEffect(() => {
    if (draftConfig.bodyType !== "json") return;
    const { success, result } = tryFormatJson(draftConfig.body ?? "");
    if (success && result !== draftConfig.body) updateConfig({ body: result });
    // Deliberately not reacting to body edits — reformatting mid-typing would
    // fight the user.
  }, [draftConfig.bodyType]);

  const jsonError = useMemo(
    () =>
      draftConfig.bodyType === "json"
        ? validateJson(draftConfig.body ?? "")
        : undefined,
    [draftConfig.body, draftConfig.bodyType],
  );
  const extractorEntries = useMemo(
    () => Object.entries(draftConfig.extractors || {}),
    [draftConfig.extractors],
  );
  const previewUrl = useMemo(
    () =>
      buildPreviewUrl(
        draftConfig.url || "",
        (draftConfig.queryParams || []) as KeyValuePair[],
      ),
    [draftConfig.queryParams, draftConfig.url],
  );

  const updateConfig = (patch: Partial<NodeModalHTTPRequestConfig>) => {
    const newConfig = normalizeHttpRequestConfig({ ...draftConfig, ...patch });
    setDraftConfig(newConfig);
    workingDataRef.current = {
      ...workingDataRef.current,
      config: { ...newConfig },
    };
    onConfigChange?.(newConfig);
  };

  const rawBodyAutocomplete = useTemplateAutocomplete<HTMLTextAreaElement>(
    draftConfig.body || "",
    (body) => updateConfig({ body }),
  );

  const updateAuth = (authPatch: Partial<AuthConfig>) => {
    updateConfig({
      auth: { ...(draftConfig.auth || { type: "none" }), ...authPatch },
    });
  };

  const expectedStatusError = useMemo(
    () =>
      parseExpectedStatusInput(expectedStatusText) === null
        ? "Enter one or more status codes between 100 and 599, e.g. 409 or 409, 422"
        : undefined,
    [expectedStatusText],
  );

  const handleExpectedStatusChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    setExpectedStatusText(text);
    const parsed = parseExpectedStatusInput(text);
    if (parsed !== null) updateConfig({ expectedStatus: parsed });
  };

  const renderParams = () => (
    <KeyValueCard
      title="Query parameters"
      icon={Link2CardIcon}
      field={{
        label: "Params",
        hint: "Legacy key=value lines are converted into rows on load.",
      }}
      pairs={(draftConfig.queryParams || []) as KeyValuePair[]}
      onChange={(queryParams) => updateConfig({ queryParams })}
      keyPlaceholder="page"
      valuePlaceholder="1"
    >
      <div className="mt-4 rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs shadow-inset">
        <p className="mb-1 text-2xs font-semibold text-text-secondary">
          Full URL preview
        </p>
        <HighlightedTemplateText value={previewUrl} />
      </div>
    </KeyValueCard>
  );

  const renderAuth = () => {
    const auth = draftConfig.auth || { type: "none" };
    return (
      <Card
        title="Authorization"
        icon={KeyRoundCardIcon}
        className="overflow-visible"
        headingLevel={3}
      >
        <div className="space-y-4">
          <FormField
            label="Auth type"
            hint="These credentials are stored with the workflow. Use {{secrets.NAME}} for sensitive values."
          >
            <ButtonSelect
              label="Auth type"
              options={AUTH_OPTIONS}
              value={auth.type}
              onChange={(value) =>
                updateAuth({ type: value as AuthConfig["type"] })
              }
            />
          </FormField>

          {auth.type === "bearer" && (
            <BearerAuthFields auth={auth} updateAuth={updateAuth} />
          )}
          {auth.type === "basic" && (
            <BasicAuthFields auth={auth} updateAuth={updateAuth} />
          )}
          {auth.type === "apiKey" && (
            <ApiKeyAuthFields auth={auth} updateAuth={updateAuth} />
          )}
          {auth.type === "oauth2" && auth.oauth2 && (
            <OAuth2AuthFields
              config={auth.oauth2}
              onChange={(patch) =>
                updateAuth({ oauth2: { ...auth.oauth2!, ...patch } })
              }
            />
          )}
          {auth.type === "awsSigV4" && auth.awsSigV4 && (
            <AwsSigV4AuthFields
              config={auth.awsSigV4}
              onChange={(patch) =>
                updateAuth({ awsSigV4: { ...auth.awsSigV4!, ...patch } })
              }
            />
          )}
          {auth.type === "digest" && auth.digest && (
            <DigestAuthFields
              config={auth.digest}
              onChange={(patch) =>
                updateAuth({ digest: { ...auth.digest!, ...patch } })
              }
            />
          )}
          {auth.type === "jwt" && auth.jwt && (
            <JwtAuthFields
              config={auth.jwt}
              onChange={(patch) =>
                updateAuth({ jwt: { ...auth.jwt!, ...patch } })
              }
            />
          )}
        </div>
      </Card>
    );
  };

  const renderBody = () => (
    <Card
      title="Request body"
      icon={FileTextCardIcon}
      className="overflow-visible"
      headingLevel={3}
    >
      <div className="space-y-4">
        <FormField label="Body type">
          <ButtonSelect
            label="Body type"
            options={BODY_TYPES}
            value={draftConfig.bodyType ?? "none"}
            onChange={(bodyType) =>
              updateConfig({ bodyType: bodyType as HTTPRequestBodyType })
            }
          />
        </FormField>

        {draftConfig.bodyType === "none" && (
          <EmptyState
            title="No request body"
            description="This request will be sent without a body."
            className="py-6"
          />
        )}

        {draftConfig.bodyType === "json" && (
          <JsonBodyEditor
            draftConfig={draftConfig}
            error={jsonError}
            updateConfig={updateConfig}
          />
        )}

        {draftConfig.bodyType === "graphql" && (
          <GraphqlBodyEditor
            graphql={draftConfig.graphql}
            onChange={(graphql) => updateConfig({ graphql })}
          />
        )}

        {draftConfig.bodyType === "jsonrpc" && (
          <JsonrpcBodyEditor
            jsonrpc={draftConfig.jsonrpc}
            allowRpcError={draftConfig.allowRpcError ?? false}
            onChange={(jsonrpc) => updateConfig({ jsonrpc })}
            onAllowRpcErrorChange={(allowRpcError) =>
              updateConfig({ allowRpcError })
            }
          />
        )}

        {draftConfig.bodyType === "soap" && (
          <SoapBodyEditor
            soap={draftConfig.soap}
            onChange={(soap) => updateConfig({ soap })}
          />
        )}

        {draftConfig.bodyType === "raw" && (
          <FormField label="Raw body">
            <TextArea
              {...rawBodyAutocomplete.props}
              rows={16}
              className="h-96 resize-none font-mono"
            />
            {rawBodyAutocomplete.list}
          </FormField>
        )}

        {draftConfig.bodyType === "form-data" && (
          <FormDataRows
            entries={draftConfig.formDataEntries || []}
            onChange={(formDataEntries) => updateConfig({ formDataEntries })}
          />
        )}

        {draftConfig.bodyType === "x-www-form-urlencoded" && (
          <FormField label="URL encoded fields">
            <div className="min-h-96">
              <KeyValueEditor
                pairs={draftConfig.urlEncodedEntries || []}
                onChange={(pairs) =>
                  updateConfig({
                    urlEncodedEntries: pairs.map((pair): UrlEncodedEntry => ({
                      ...pair,
                      active: true,
                    })),
                  })
                }
              />
            </div>
          </FormField>
        )}

        {draftConfig.bodyType === "binary" && (
          <FormField label="Binary file">
            <div className="min-h-96">
              <FileUploadSection
                fileUploads={draftConfig.fileUploads || []}
                onUpdate={(fileUploads: FileUpload[]) =>
                  updateConfig({ fileUploads })
                }
              />
            </div>
          </FormField>
        )}
      </div>
    </Card>
  );

  const renderSettings = () => (
    <div className="space-y-4">
      <Card title="Request settings" icon={TypeCardIcon} flush headingLevel={3}>
        <div className="divide-y divide-border">
          <SettingRow
            title="Timeout"
            description="Seconds, between 1 and 300."
            control={
              <div className="flex items-center gap-1.5">
                <div className="w-24">
                  <Input
                    aria-label="Timeout"
                    type="number"
                    min={1}
                    max={300}
                    value={draftConfig.timeout ?? 30}
                    onChange={(event) =>
                      updateConfig({
                        timeout: Number(event.target.value) || 30,
                      })
                    }
                  />
                </div>
                <span className="text-xs text-text-secondary">s</span>
              </div>
            }
          />
          <SwitchRow
            title="Follow redirects"
            checked={draftConfig.followRedirects ?? true}
            onChange={(followRedirects) => updateConfig({ followRedirects })}
          />
          <SwitchRow
            title="SSL verify"
            checked={draftConfig.sslVerify ?? true}
            onChange={(sslVerify) => updateConfig({ sslVerify })}
          />
          <SwitchRow
            title="Use cookie jar"
            description="Send the cookies earlier responses in this run set, and keep the ones this response sets. Off sends only this request's own cookies."
            checked={draftConfig.useCookieJar ?? true}
            onChange={(useCookieJar) => updateConfig({ useCookieJar })}
          />
          <SwitchRow
            title="Continue on failure"
            description="Overrides the workflow's Continue on Fail setting for this node only — on, it keeps the run going past this request even if the workflow-level setting is off."
            checked={draftConfig.continueOnFail ?? false}
            onChange={(continueOnFail) => updateConfig({ continueOnFail })}
          />
          <SettingRow
            block
            title="Expected status"
            description="For negative tests: the request is supposed to be rejected, e.g. 409. Fails on any other status, including 2xx. Omit for the default, where any 2xx passes."
            control={
              <Input
                aria-label="Expected status"
                {...(expectedStatusError ? { error: expectedStatusError } : {})}
                value={expectedStatusText}
                onChange={handleExpectedStatusChange}
                placeholder="e.g. 409 or 409, 422"
                className="font-mono"
              />
            }
          />
        </div>
      </Card>

      <RetrySettings
        retry={draftConfig.retry}
        onChange={(retry) => updateConfig({ retry })}
      />

      <ContractSettings
        contract={draftConfig.contract}
        onChange={(contract) => updateConfig({ contract })}
      />

      {draftConfig.responseSchemas &&
        Object.keys(draftConfig.responseSchemas).length > 0 && (
          <ResponseSchemaSettings
            schemas={draftConfig.responseSchemas}
            onChange={(responseSchemas) => updateConfig({ responseSchemas })}
          />
        )}

      <Card
        title="Store response as variables"
        icon={PuzzleCardIcon}
        headingLevel={3}
      >
        <div className="mb-3 space-y-2">
          {extractorEntries.map(([variableName, responsePath]) => (
            <ExtractorRow
              key={variableName}
              variableName={variableName}
              responsePath={responsePath}
              {...(lastResult ? { lastResult } : {})}
              onRemove={() => {
                const extractors = { ...(draftConfig.extractors || {}) };
                delete extractors[variableName];
                updateConfig({ extractors });
              }}
            />
          ))}
          {extractorEntries.length === 0 && (
            <EmptyState
              title="No response variables yet"
              description="Run the request, then hover a value in the response tree and click the variable icon to store it."
              className="py-6"
            />
          )}
        </div>

        {extractorEntries.length > 0 && (
          <FormField label="When a value is missing" className="mb-3">
            <ButtonSelect
              label="When a value is missing"
              options={[
                { label: "Warn", value: "warn" },
                { label: "Fail the step", value: "fail" },
              ]}
              value={draftConfig.extractorMiss ?? "warn"}
              onChange={(next) =>
                updateConfig({
                  extractorMiss: next === "fail" ? "fail" : undefined,
                })
              }
            />
          </FormField>
        )}

        {showManualExtractorForm ? (
          <ExtractorForm
            existingNames={Object.keys(draftConfig.extractors || {})}
            onAdd={(variableName, responsePath) =>
              updateConfig({
                extractors: {
                  ...(draftConfig.extractors || {}),
                  [variableName]: responsePath,
                },
              })
            }
          />
        ) : (
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => setShowManualExtractorForm(true)}
          >
            <Plus className="h-4 w-4" />
            Add manually
          </Button>
        )}
      </Card>
    </div>
  );

  return (
    <div className="space-y-4">
      {activeTab === "params" && renderParams()}
      {activeTab === "auth" && renderAuth()}
      {activeTab === "headers" && (
        <KeyValueCard
          title="Headers"
          icon={FileTextCardIcon}
          field={{ label: "Header rows" }}
          pairs={(draftConfig.headers || []) as KeyValuePair[]}
          onChange={(headers) => updateConfig({ headers })}
          keyPlaceholder="Content-Type"
          valuePlaceholder="application/json"
        />
      )}
      {activeTab === "body" && renderBody()}
      {activeTab === "cookies" && (
        <KeyValueCard
          title="Cookies"
          icon={KeyRoundCardIcon}
          field={{
            label: "Cookie rows",
            hint: "Single line key=value cookies.",
          }}
          pairs={(draftConfig.cookies || []) as KeyValuePair[]}
          onChange={(cookies) => updateConfig({ cookies })}
          keyPlaceholder="session"
          valuePlaceholder="{{variables.sessionId}}"
        />
      )}
      {activeTab === "scripts" && (
        <HttpScriptsEditor
          scripts={draftConfig.scripts}
          onChange={(scripts) => updateConfig({ scripts })}
        />
      )}
      {activeTab === "settings" && renderSettings()}
    </div>
  );
}

function FormDataRows({
  entries,
  onChange,
}: {
  entries: FormDataEntry[];
  onChange: (entries: FormDataEntry[]) => void;
}) {
  const updateEntry = (index: number, patch: Partial<FormDataEntry>) =>
    onChange(patchAt(entries, index, patch));
  return (
    <FormField label="Form-data rows">
      <div className="min-h-96 space-y-2">
        {entries.length === 0 && (
          <EmptyState
            icon={
              <FilePlus2
                className="h-8 w-8 text-text-muted"
                strokeWidth={1.5}
              />
            }
            title="No form-data rows"
            description={
              offers("run-files")
                ? "Add a text field or file reference to the multipart request."
                : "Add a text field to the multipart request."
            }
            className="py-6"
          />
        )}
        {entries.map((entry, index) => (
          <div
            key={`${entry.key}-${index}`}
            className="grid items-center gap-2 md:grid-cols-[1fr_1fr_auto_auto_auto]"
          >
            <Input
              value={entry.key}
              onChange={(event) =>
                updateEntry(index, { key: event.target.value })
              }
              placeholder="field"
              aria-label={`Field name ${index + 1}`}
              className="font-mono"
            />
            <Input
              value={entry.value}
              onChange={(event) =>
                updateEntry(index, { value: event.target.value })
              }
              placeholder="value or file ref"
              aria-label={`Field value ${index + 1}`}
              className="font-mono"
            />
            {/* A host may send no file by its path. A row that already is one can be turned back. */}
            {!offers("run-files") && entry.type !== "file" ? (
              <span />
            ) : (
              <IconSwitch
                checked={entry.type === "file"}
                onCheckedChange={(checked) =>
                  updateEntry(index, { type: checked ? "file" : "text" })
                }
                aria-label={`Value type, row ${index + 1}`}
                checkedIcon={<File className="h-3 w-3" />}
                uncheckedIcon={<Type className="h-3 w-3" />}
                checkedLabel="File"
                uncheckedLabel="Text"
              />
            )}
            <Toggle
              label="Include"
              aria-label={`Include row ${index + 1}`}
              checked={entry.active}
              onChange={(event) =>
                updateEntry(index, { active: event.target.checked })
              }
            />
            <IconButton
              tooltip={`Remove row ${index + 1}`}
              size="xs"
              variant="ghost"
              onClick={() => onChange(removeAt(entries, index))}
            >
              <Trash2 className="h-4 w-4" />
            </IconButton>
          </div>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            onChange([
              ...entries,
              { key: "", value: "", type: "text", active: true },
            ])
          }
        >
          <Plus className="h-4 w-4" />
          Add row
        </Button>
      </div>
    </FormField>
  );
}
