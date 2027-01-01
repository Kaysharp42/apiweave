import { memo, useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useFloating,
} from "@floating-ui/react";
import { useNodeConfigPatch } from "../../hooks/useNodeConfigPatch";
import { useOutgoingBranchCount } from "../../hooks/useNodeBranches";
import { useWorkflow } from "../../contexts/WorkflowContext";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { extractorMisses } from "@shared/extractors/extractorWarnings";
import { IconButton } from "../atoms/IconButton";
import FileUploadSection from "../FileUploadSection";
import type { FileUpload } from "../../types/FileUpload";
import type { HttpFileUploadsProps } from "../../types/HttpFileUploadsProps";
import {
  Puzzle,
  Trash2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Snowflake,
  Repeat,
  Globe,
} from "lucide-react";
import { formatDuration, formatSize } from "../../utils/formatNodeMetrics";
import { httpStatusText } from "../../utils/httpStatusText";
import { BeautifyButton } from "../molecules/BeautifyButton";
import { TemplateTextArea } from "../molecules/TemplateAutocomplete";
import {
  ExtractorForm,
  normalizeExtractorPath,
} from "../molecules/ExtractorForm";
import {
  countKeyValuePairs,
  previewBody,
  stringifyBody,
  stringifyKeyValuePairs,
} from "../node-modal/httpRequestConfigCompat";
import { NodeField } from "../atoms/flow/NodeField";
import {
  NODE_TEXTAREA_CLASS,
  nodeInputClass,
} from "../atoms/flow/nodeControlClasses";
import { FIELD_ERROR_CLASS } from "../atoms/fieldClasses";
import type { NodeStatus } from "../../types/NodeStatus";
import type { HttpMethod } from "@shared/types/HttpMethod";
import type {
  HTTPRequestNodeData,
  HTTPRequestNodeProps,
  SchemaWarning,
} from "../../types/HTTPRequestNodeProps";

/**
 * The four `key=value` textareas in the expanded body. They differ only in
 * label, placeholder and which config key they write, so they are a table
 * rather than four near-identical JSX blocks.
 */
const KEY_VALUE_FIELDS = [
  {
    configKey: "queryParams",
    label: "Query parameters",
    hint: "(key=value)",
    ariaLabel: "Query parameters",
    placeholder: "page=1\nlimit=10",
  },
  {
    configKey: "pathVariables",
    label: "Path variables",
    hint: "(Use {name} in URL)",
    ariaLabel: "Path variables",
    placeholder: "userId={{prev.response.body.id}}",
  },
  {
    configKey: "headers",
    label: "Headers",
    hint: "(key=value)",
    ariaLabel: "Headers",
    placeholder:
      "Content-Type=application/json\nAuthorization=Bearer {{variables.token}}",
  },
  {
    configKey: "cookies",
    label: "Cookies",
    hint: "(key=value)",
    ariaLabel: "Cookies",
    // Not `{{prev.response.cookies.…}}`: the executor's result object carries
    // no cookies, so that reference goes out as literal text. Only an
    // assertion (source: "cookies") can read one back.
    placeholder: "session={{variables.sessionId}}",
  },
] as const;

const HTTP_METHODS: HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "HEAD",
  "OPTIONS",
];

/** A narrow well for the method: the select sizes to its content, beside the URL. */
const METHOD_SELECT_CLASS =
  "nodrag shrink-0 cursor-pointer rounded-node-ctl bg-well px-1.5 py-0.5 text-xs font-mono text-text-primary shadow-inset focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)";

/** The URL field keeps its field height while the autocomplete panel grows. */
const URL_FIELD_CLASS =
  "nodrag min-h-[58px] w-full resize-y rounded-node-ctl bg-well px-2 py-1 text-xs font-mono text-text-primary shadow-inset wrap-break-word field-sizing-content max-h-30 placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)";

/** A read-only value on a well chip: an extractor's name or its path. */
const EXTRACTOR_VALUE_CLASS =
  "min-w-0 flex-1 truncate rounded-node-chip bg-well px-1.5 py-0.5 font-mono text-xs text-text-primary shadow-inset";

const formatRefreshTime = (isoValue: string | undefined): string => {
  if (!isoValue) return "Unavailable";
  const parsedDate = new Date(isoValue);
  if (Number.isNaN(parsedDate.getTime())) {
    return isoValue;
  }
  return parsedDate.toLocaleString();
};

interface SchemaWarningBadgeProps {
  warning: SchemaWarning;
}

const SchemaWarningBadge = ({ warning }: SchemaWarningBadgeProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Hover opens the popover before the click lands, so a plain toggle would
  // close what the pointer just opened. Remember that hover (not focus) opened
  // it and let the first click keep it open; a second click closes it. Keyboard
  // focus never sets this, so Enter still toggles as before.
  const openedByHoverRef = useRef(false);
  // Escape returns focus to the trigger from inside the popover. That focus
  // event reaches the wrapper's `onFocus`, which cannot tell it from the user
  // tabbing in and would reopen what Escape just closed. Set only for the
  // duration of that one `focus()` call.
  const isRestoringFocusRef = useRef(false);

  const closePopover = useCallback(() => {
    openedByHoverRef.current = false;
    setIsOpen(false);
  }, []);

  // The node card clips its overflow, so the popover is portalled to the body
  // and positioned against the trigger; "inside" means the wrapper or it.
  const { refs, floatingStyles } = useFloating({
    open: isOpen,
    // The trigger is an icon beside the title, so the popover grows to its
    // right edge: `bottom-end` spread it left over the neighbouring node.
    placement: "bottom-start",
    whileElementsMounted: autoUpdate,
    middleware: [offset(4), flip(), shift({ padding: 8 })],
  });
  const isInside = useCallback(
    (target: EventTarget | null) =>
      target instanceof Node &&
      Boolean(
        wrapperRef.current?.contains(target) ||
        refs.floating.current?.contains(target),
      ),
    [refs.floating],
  );

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (!isInside(event.target)) closePopover();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closePopover();
        // Return focus only when it was inside the popover: a hover-opened
        // popover must not pull focus out of a field elsewhere on the canvas.
        // `focus()` dispatches its focus event synchronously, so the guard is
        // disarmed right after it and can never outlive this one call, even if
        // the trigger could not take focus.
        const trigger = triggerRef.current;
        const active = document.activeElement;
        if (trigger && active !== trigger && isInside(active)) {
          isRestoringFocusRef.current = true;
          try {
            trigger.focus();
          } finally {
            isRestoringFocusRef.current = false;
          }
        }
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside, {
      passive: true,
    });
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isInside, closePopover]);

  const handleWarningPopoverBlur = useCallback(
    (event: React.FocusEvent) => {
      const nextFocusedElement = event.relatedTarget;
      if (!nextFocusedElement) return;
      if (!isInside(nextFocusedElement)) closePopover();
    },
    [isInside, closePopover],
  );

  const refreshedLabel = useMemo(
    () => formatRefreshTime(warning?.refreshedAt),
    [warning?.refreshedAt],
  );

  if (!warning) return null;

  return (
    <div
      ref={wrapperRef}
      className="relative shrink-0"
      onMouseEnter={() => {
        openedByHoverRef.current = true;
        setIsOpen(true);
      }}
      onMouseLeave={closePopover}
      onFocus={() => {
        if (isRestoringFocusRef.current) return;
        setIsOpen(true);
      }}
      onBlur={handleWarningPopoverBlur}
    >
      <button
        ref={(node) => {
          triggerRef.current = node;
          refs.setReference(node);
        }}
        type="button"
        // Icon-only: the header row hides a chip that does not fit, and a
        // hidden chip that is also a button is a tab stop nobody can see. The
        // glyph always fits; the label carries the meaning, the title names it
        // for the pointer, and the popover holds the details.
        className="nodrag flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded-node-chip text-status-warning focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
        title="Check the API"
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls="schema-warning-popover"
        aria-label="Show Swagger warning details"
        onClick={(event) => {
          event.stopPropagation();
          if (openedByHoverRef.current) {
            // The hover that preceded this click opened it; keep it open. The
            // next click (no fresh hover) toggles it closed.
            openedByHoverRef.current = false;
            setIsOpen(true);
            return;
          }
          setIsOpen((previousState) => !previousState);
        }}
      >
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
      </button>

      {isOpen && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            id="schema-warning-popover"
            role="dialog"
            aria-label="Swagger warning details"
            className="nodrag z-120 w-[260px] max-w-[calc(100vw-2rem)] rounded-(--aw-radius-lg) bg-surface-float p-2.5 shadow-float"
            onMouseEnter={() => setIsOpen(true)}
          >
            <div className="mb-1 flex items-center gap-1 text-xs font-semibold text-text-primary">
              <AlertTriangle
                className="h-3 w-3 shrink-0 text-status-warning"
                aria-hidden="true"
              />
              Swagger warning
            </div>
            <p className="text-xs leading-snug wrap-break-word text-text-primary">
              {warning.text}
            </p>

            <dl className="mt-2 space-y-1 border-t border-border pt-2">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-2xs text-text-secondary">Refreshed</dt>
                <dd className="text-2xs tabular-nums text-text-primary">
                  {refreshedLabel}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-2xs text-text-secondary">Source</dt>
                <dd>
                  {warning.sourceUrl ? (
                    <a
                      href={warning.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block break-all font-mono text-2xs text-text-primary underline focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
                      title={warning.sourceUrl}
                    >
                      {warning.sourceUrl}
                    </a>
                  ) : (
                    <span className="text-2xs text-(--aw-node-text-muted)">
                      Unavailable
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>
        </FloatingPortal>
      )}
    </div>
  );
};

interface ResponsePreviewProps {
  result: HTTPRequestNodeData["executionResult"];
  status: NodeStatus | undefined;
}

const ResponsePreview = ({ result, status }: ResponsePreviewProps) => {
  const [isBodyExpanded, setIsBodyExpanded] = useState(false);
  const [isBodyBeautified, setIsBodyBeautified] = useState(true);

  const bodyStr = useMemo(() => {
    if (!result?.body) return "";
    const raw =
      typeof result.body === "string"
        ? result.body
        : JSON.stringify(result.body, null, 2);
    if (!isBodyBeautified) {
      try {
        return JSON.stringify(JSON.parse(raw));
      } catch {
        return raw;
      }
    }
    return raw;
  }, [result?.body, isBodyBeautified]);

  const handleToggleBodyFormat = useCallback(() => {
    setIsBodyBeautified((prev) => !prev);
  }, []);

  if (!result) return null;

  // The status code, its reason phrase, the duration and the response size all
  // live in the run strip's summary and metrics row now. What is left here is
  // the detail the strip cannot hold: content type, cookies, and the body.
  const responseMetadata = [
    result.contentType,
    result.bodyFormat ? `body: ${result.bodyFormat}` : undefined,
  ].filter((metadata): metadata is string => Boolean(metadata));

  return (
    <div className="mt-2 border-t border-border pt-2">
      <div className="mb-1 text-xs font-medium text-text-secondary">
        Response
      </div>

      {responseMetadata.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {responseMetadata.map((metadata) => (
            <NodeChip key={metadata}>{metadata}</NodeChip>
          ))}
        </div>
      )}

      {result.cookies && Object.keys(result.cookies).length > 0 && (
        <div className="mt-1 text-xs text-text-secondary">
          <span className="font-medium">Cookies</span>
          <div className="mt-0.5 space-y-0.5 pl-2">
            {Object.entries(result.cookies).map(([key, value]) => (
              <div key={key} className="flex items-center gap-1">
                <NodeChip mono>{key}</NodeChip>
                <span className="text-xs text-text-primary">: {value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {result.body && (
        <div
          className={[
            "mt-1 rounded-node-ctl bg-well shadow-inset",
            status === "error" ? FIELD_ERROR_CLASS : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="mb-0.5 flex items-center justify-between text-xs font-medium text-text-secondary">
            <span>Body</span>
            <div className="flex items-center gap-1">
              <IconButton
                tooltip={isBodyBeautified ? "Minify JSON" : "Beautify JSON"}
                size="xs"
                variant="ghost"
                className="nodrag"
                onClick={handleToggleBodyFormat}
              >
                <Puzzle className="h-3 w-3" />
              </IconButton>
              <IconButton
                tooltip={
                  isBodyExpanded
                    ? "Collapse response body"
                    : "Expand response body"
                }
                size="xs"
                variant="ghost"
                className="nodrag"
                onClick={() => setIsBodyExpanded(!isBodyExpanded)}
              >
                {isBodyExpanded ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </IconButton>
            </div>
          </div>
          <textarea
            className="nodrag block w-full resize-y overflow-y-auto rounded-node-ctl bg-transparent px-1.5 py-1 font-mono text-xs text-text-primary outline-hidden focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
            style={{ height: isBodyExpanded ? "600px" : "150px" }}
            aria-label="Response body"
            value={bodyStr}
            readOnly
            onFocus={(e) => e.target.select()}
          />
        </div>
      )}

      {(result.error || status === "error") && (
        <div className="mt-1 text-xs text-status-error">
          <span className="font-medium">Error:</span>{" "}
          {result.error ||
            (result.statusCode
              ? `HTTP ${result.statusCode}`
              : "The request failed.")}
        </div>
      )}
    </div>
  );
};

const HttpFileUploads = ({ fileUploads, onUpdate }: HttpFileUploadsProps) => {
  const { availableVariables } = useWorkflow();
  return (
    <FileUploadSection
      fileUploads={fileUploads}
      onUpdate={onUpdate}
      variables={availableVariables}
    />
  );
};

const HTTPRequestNode = ({ id, data, selected }: HTTPRequestNodeProps) => {
  const updateNodeData = useNodeConfigPatch(id);
  const branchCount = useOutgoingBranchCount(id);

  const method = (data.config?.method ?? "GET") as HttpMethod;

  const headerCount = countKeyValuePairs(data.config?.headers);
  const extractorCount = data.config?.extractors
    ? Object.keys(data.config.extractors).length
    : 0;
  const hasBody = data.config?.body && data.config?.method !== "GET";
  const bodyPreview = previewBody(data.config?.body);

  const icon = useMemo(() => <Globe className="w-4 h-4" />, []);

  // The method is the first word of the rest line (`POST api.shop…`) and the
  // method select once the node is expanded, so it is named by words rather
  // than by a colour at rest.

  const attemptCount = data.executionResult?.attempts?.length;
  const missed =
    data.executionStatus === "success"
      ? extractorMisses(data.executionResult?.extractorOutcomes)
      : [];
  // Short, so it fits: a chip that does not fit the header line is hidden.
  const missedNames = missed.map((miss) => miss.variableName).join(", ");
  const typeChip = useMemo(
    () => (
      <>
        {missedNames && (
          <NodeChip tone="warning" title={`No value for ${missedNames}`}>
            No value<span className="sr-only"> for {missedNames}</span>
          </NodeChip>
        )}
        {data.schemaRefreshWarning && (
          <SchemaWarningBadge warning={data.schemaRefreshWarning} />
        )}
        {branchCount > 1 && (
          <NodeChip
            icon={<Snowflake className="h-3 w-3" />}
            title={`${branchCount} parallel branches`}
          >
            {branchCount}x
          </NodeChip>
        )}
        {attemptCount !== undefined && attemptCount > 1 && (
          <NodeChip
            icon={<Repeat className="h-3 w-3" />}
            title={`Sent ${attemptCount} times`}
          >
            {attemptCount}
          </NodeChip>
        )}
      </>
    ),
    [branchCount, data.schemaRefreshWarning, attemptCount, missedNames],
  );

  const status = data.executionStatus ?? "idle";
  const url = data.config?.url ?? "";
  const result = data.executionResult;
  const responseTime = result?.responseTimeMs ?? result?.duration;
  // A request that failed before it was sent (auth, body, pre-request script)
  // records 0, and "0ms" would read as a measurement of nothing — the same
  // rule as gRPC, SSE and WebSocket.
  const durationMetric =
    status === "error" && responseTime === 0
      ? null
      : formatDuration(responseTime);
  const sizeMetric = formatSize(result?.responseSizeBytes);

  /** `200 OK`, `502 Bad Gateway`, or the transport error when there is no code. */
  const resultSummary = useMemo(() => {
    if (!result) return undefined;

    if (result.statusCode) {
      const phrase = httpStatusText(result.statusCode);
      return {
        operation: String(result.statusCode),
        // A status code is a figure: DM Sans 600 tabular, not mono.
        figure: true,
        ...(phrase && { argument: phrase }),
      };
    }

    if (result.error) return { operation: "failed", argument: result.error };

    return undefined;
  }, [result]);

  return (
    <BaseNode
      title={data.label ?? NODE_KIND_NAMES["http-request"]}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      editable
      handleLeft={{ type: "target" }}
      handleRight={{ type: "source" }}
      collapsible={true}
      typeChip={typeChip}
      restLine={{
        operation: method,
        ...(url ? { argument: url } : { argument: "no URL set" }),
      }}
      activityLine={{
        operation: method,
        ...(url && { argument: url }),
      }}
      {...(resultSummary && { resultSummary })}
      // The status code is already the result line above. Repeating it here —
      // "200 OK" then "200 · — · —" — says one thing twice and pads the row
      // with dashes for measurements that never arrived.
      metrics={[
        ...(durationMetric
          ? [{ label: "duration", value: durationMetric }]
          : []),
        ...(sizeMetric ? [{ label: "size", value: sizeMetric }] : []),
      ]}
      progress={status === "running" ? "indeterminate" : null}
      className="max-w-node"
    >
      {({ isExpanded }) =>
        !isExpanded ? null : (
          <div className="space-y-1.5 p-3">
            <div className="space-y-1">
              <select
                aria-label="HTTP method"
                className={METHOD_SELECT_CLASS}
                value={method}
                onChange={(e) => updateNodeData("method", e.target.value)}
              >
                {HTTP_METHODS.map((httpMethod) => (
                  <option key={httpMethod} value={httpMethod}>
                    {httpMethod === "DELETE" ? "DEL" : httpMethod}
                  </option>
                ))}
              </select>

              {/* The URL gets its own row: beside the method select it was
                  narrow enough to split `auth/login` inside the word. At full
                  node width a normal URL fits on one line; `wrap-break-word`
                  breaks a token that cannot fit instead of clipping its tail,
                  and `field-sizing-content` grows the field to those lines
                  rather than hiding the rest below two rows — up to
                  `max-h-30` (about seven lines), past which it scrolls so a
                  URL carrying a token cannot grow the node without bound. */}
              <TemplateTextArea
                aria-label="Request URL"
                placeholder="Enter URL..."
                rows={2}
                title={url}
                className={URL_FIELD_CLASS}
                value={url}
                onValueChange={(next) => updateNodeData("url", next)}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {headerCount > 0 && (
                <NodeChip>
                  {headerCount} header{headerCount > 1 ? "s" : ""}
                </NodeChip>
              )}
              {extractorCount > 0 && (
                <NodeChip>
                  {extractorCount} extractor{extractorCount > 1 ? "s" : ""}
                </NodeChip>
              )}
              {hasBody && bodyPreview && (
                <NodeChip
                  mono
                  title={stringifyBody(data.config?.body)}
                  className="max-w-full"
                >
                  <span className="min-w-0 truncate">{bodyPreview}</span>
                </NodeChip>
              )}
            </div>

            <div className="space-y-1.5 border-t border-border pt-1.5">
              {KEY_VALUE_FIELDS.map((field) => (
                <NodeField
                  key={field.configKey}
                  htmlFor={`http-request-${field.configKey}`}
                  label={field.label}
                  hint={field.hint}
                >
                  <TemplateTextArea
                    id={`http-request-${field.configKey}`}
                    aria-label={field.ariaLabel}
                    className={NODE_TEXTAREA_CLASS}
                    rows={2}
                    placeholder={field.placeholder}
                    value={stringifyKeyValuePairs(
                      data.config?.[field.configKey],
                    )}
                    onValueChange={(next) =>
                      updateNodeData(field.configKey, next)
                    }
                  />
                </NodeField>
              ))}

              {method !== "GET" && (
                <NodeField htmlFor="http-request-body" label="Body">
                  <div className="relative">
                    <TemplateTextArea
                      scrollable
                      id="http-request-body"
                      aria-label="Request body"
                      placeholder={'{\n  "key": "value"\n}'}
                      value={stringifyBody(data.config?.body)}
                      onValueChange={(next) => updateNodeData("body", next)}
                    />
                    <div className="absolute top-1 right-1">
                      <BeautifyButton
                        size="xs"
                        value={stringifyBody(data.config?.body)}
                        onChange={(val) => updateNodeData("body", val)}
                      />
                    </div>
                  </div>
                </NodeField>
              )}

              <NodeField
                htmlFor="http-request-timeout"
                label="Timeout (seconds)"
              >
                <input
                  id="http-request-timeout"
                  type="number"
                  aria-label="Timeout in seconds"
                  className={nodeInputClass({ width: "w-16" })}
                  value={data.config?.timeout ?? 30}
                  onChange={(e) =>
                    updateNodeData("timeout", parseInt(e.target.value))
                  }
                  min="1"
                />
              </NodeField>

              <div className="mt-2 border-t border-border pt-2">
                <div className="mb-1 flex items-center gap-1 text-xs font-medium text-text-secondary">
                  <Puzzle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Store response as variables</span>
                </div>
                <div className="mb-2 space-y-1">
                  {data.config?.extractors &&
                  Object.entries(data.config.extractors).length > 0 ? (
                    Object.entries(data.config.extractors).map(
                      ([varName, varPath]) => {
                        const displayPath = normalizeExtractorPath(varPath);
                        return (
                          <div
                            key={varName}
                            className="flex items-center gap-1 text-xs"
                          >
                            <span
                              className={EXTRACTOR_VALUE_CLASS}
                              title={varName}
                            >
                              {varName}
                            </span>
                            <span
                              aria-hidden="true"
                              className="text-(--aw-node-text-muted)"
                            >
                              &larr;
                            </span>
                            <span
                              className={EXTRACTOR_VALUE_CLASS}
                              title={displayPath}
                            >
                              {displayPath}
                            </span>
                            <IconButton
                              tooltip={`Delete extractor ${varName}`}
                              size="xs"
                              variant="ghost"
                              className="nodrag shrink-0 hover:text-status-error!"
                              onClick={() => {
                                const newExtractors = {
                                  ...data.config?.extractors,
                                };
                                delete newExtractors[varName];
                                updateNodeData("extractors", newExtractors);
                              }}
                            >
                              <Trash2 className="h-3 w-3" />
                            </IconButton>
                          </div>
                        );
                      },
                    )
                  ) : (
                    <div className="text-xs text-(--aw-node-text-muted)">
                      No extractors yet
                    </div>
                  )}
                </div>
                <ExtractorForm
                  onAdd={(varName, varPath) => {
                    const newExtractors = {
                      ...(data.config?.extractors ?? {}),
                      [varName]: normalizeExtractorPath(varPath),
                    };
                    updateNodeData("extractors", newExtractors);
                  }}
                />
              </div>

              <HttpFileUploads
                fileUploads={data.config?.fileUploads ?? []}
                onUpdate={(files: FileUpload[]) =>
                  updateNodeData("fileUploads", files)
                }
              />
            </div>

            <ResponsePreview
              result={data.executionResult}
              status={data.executionStatus}
            />
          </div>
        )
      }
    </BaseNode>
  );
};

export default memo(HTTPRequestNode);
