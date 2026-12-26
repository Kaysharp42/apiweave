import { useMemo, useState } from "react";
import { Code2, Copy, FileText, Repeat, Timer } from "lucide-react";
import { Badge } from "../atoms/Badge";
import { IconButton } from "../atoms/IconButton";
import { EmptyState } from "../molecules/EmptyState";
import { ErrorBoundary } from "../molecules/ErrorBoundary";
import { Notice } from "../molecules/Notice";
import { ResponseInspector } from "../molecules/ResponseInspector";
import { SearchInput } from "../molecules/SearchInput";
import { SecretResolutionIndicator } from "../molecules/SecretResolutionIndicator";
import { formatNodeOutputDuration } from "../../utils/nodeOutputStatus";
import {
  createInspectorResponse,
  createInspectorMetadata,
  getRawBody,
  getNumberValue,
  sentRequestProps,
} from "./nodeModalUtils";
import { buildCurlCommand, buildFetchCommand } from "./copyAsCurl";
import { ScriptOutcomes } from "./ScriptOutcomes";
import { ExtractorWarningNotice } from "./ExtractorWarningNotice";
import { RedirectWarningNotice } from "./RedirectWarningNotice";
import type { HttpAttempt } from "@shared/types/HttpAttempt";
import type { ScriptOutcome } from "@shared/types/ScriptOutcome";
import type { SentCookie } from "@shared/types/SentCookie";
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type { ResolvedSecretInfo } from "@shared/types/ResolvedSecretInfo";
import type { HttpRequestOutputPanelProps } from "../../types";
import { httpStatusVariant } from "../../utils/httpStatusVariant";
import { readSnapshotActual } from "../../utils/snapshotActual";
import { SnapshotReview } from "./SnapshotReview";
import { ValueViolations } from "./ValueViolations";

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return "Size unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function HttpRequestOutputPanel({
  node,
  initialConfig,
  output,
  extractors,
  onAddExtractor,
  onRemoveExtractor,
}: HttpRequestOutputPanelProps) {
  const [filterQuery, setFilterQuery] = useState("");
  const [copyLabel, setCopyLabel] = useState<string | null>(null);
  const response = output ? createInspectorResponse(output) : null;
  const metadata = output
    ? createInspectorMetadata(output, response)
    : undefined;
  const rawBody = output ? getRawBody(output) : undefined;
  const errorText =
    typeof output?.error === "string"
      ? output.error
      : typeof output?.message === "string"
        ? output.message
        : undefined;
  const statusCode = response?.status;
  const durationLabel = formatNodeOutputDuration(
    metadata?.responseTimeMs ?? getNumberValue(output ?? undefined, "duration"),
  );
  const responseSize = formatBytes(metadata?.responseSizeBytes);
  // The runner stores at most the first 1 MiB of a body, and a body that is
  // not UTF-8 text as base64.
  const truncated = output?.truncated === true;
  const base64Body = output?.bodyEncoding === "base64";
  const requestLabel = `${initialConfig.method || "GET"} ${initialConfig.url || "Untitled request"}`;
  const outputRecord = output as Record<string, unknown> | null;
  const secretRefs = Array.isArray(outputRecord?.secretRefs)
    ? (outputRecord!.secretRefs as readonly string[])
    : [];
  const resolvedSecrets = outputRecord?.resolvedSecrets as
    readonly ResolvedSecretInfo[] | undefined;
  // Set only on a node with Retry: every request it sent; the response shown is the last one's.
  const attempts = Array.isArray(outputRecord?.attempts)
    ? (outputRecord!.attempts as readonly HttpAttempt[])
    : undefined;
  // Cookie names and sources the request carried; absent on a run that did not record them.
  const sentCookies = Array.isArray(outputRecord?.sentCookies)
    ? (outputRecord!.sentCookies as readonly SentCookie[])
    : undefined;

  // Set only on a node with scripts: what each one did on this run.
  const scripts = Array.isArray(outputRecord?.scripts)
    ? (outputRecord!.scripts as readonly ScriptOutcome[])
    : [];

  // The node's own rules: `matchesSnapshot` ones get Accept snapshot, and a
  // failed snapshot or `matchesSchema` rule lists where the value broke it.
  const assertions = Array.isArray(outputRecord?.assertions)
    ? (outputRecord!.assertions as readonly AssertionEvaluation[])
    : [];
  const snapshotFailed = assertions.some(
    (rule) => rule.operator === "matchesSnapshot" && rule.outcome === "fail",
  );
  const schemaErrors = assertions.flatMap((rule) => rule.schemaErrors ?? []);

  const commands = useMemo(
    () => ({
      curl: buildCurlCommand(initialConfig),
      fetch: buildFetchCommand(initialConfig),
    }),
    [initialConfig],
  );

  const copyCommand = async (kind: "curl" | "fetch") => {
    await navigator.clipboard.writeText(commands[kind]);
    setCopyLabel(kind);
    window.setTimeout(() => setCopyLabel(null), 1200);
  };

  if (!output || node.type !== "http-request") {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-surface p-6">
        <EmptyState
          icon={
            <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
          }
          title="No response yet"
          description="Execute this node to view data."
          className="min-h-40 py-8"
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 flex-col gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge variant={httpStatusVariant(statusCode)} size="sm">
              {statusCode || "—"}
            </Badge>
            {durationLabel && (
              <Badge variant="secondary" size="sm" className="tabular-nums">
                <Timer className="h-3 w-3" />
                {durationLabel}
              </Badge>
            )}
            <Badge variant="secondary" size="sm" className="tabular-nums">
              {responseSize}
            </Badge>
            {attempts && (
              <Badge
                variant="secondary"
                size="sm"
                title={attempts
                  .map(
                    (attempt, index) =>
                      `#${index + 1}: ${attempt.statusCode ?? attempt.error ?? "no response"} · ${attempt.duration} ms`,
                  )
                  .join("\n")}
              >
                <Repeat className="h-3 w-3" />
                {attempts.length}{" "}
                {attempts.length === 1 ? "attempt" : "attempts"}
              </Badge>
            )}
            {truncated && (
              <Badge variant="warning" size="sm">
                Body truncated to first 1 MB
              </Badge>
            )}
            {base64Body && (
              <Badge variant="secondary" size="sm">
                Binary body (base64)
              </Badge>
            )}
            <span className="min-w-0 truncate font-mono text-xs text-text-secondary">
              {requestLabel}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <IconButton
              tooltip={copyLabel === "curl" ? "Copied cURL" : "Copy as cURL"}
              size="sm"
              variant="secondary"
              onClick={() => void copyCommand("curl")}
            >
              <Copy className="h-4 w-4" />
            </IconButton>
            <IconButton
              tooltip={copyLabel === "fetch" ? "Copied fetch" : "Copy as fetch"}
              size="sm"
              variant="secondary"
              onClick={() => void copyCommand("fetch")}
            >
              <Code2 className="h-4 w-4" />
            </IconButton>
          </div>
        </div>
        {secretRefs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-2xs font-semibold text-text-secondary">
              Secrets
            </span>
            <SecretResolutionIndicator
              secretRefs={secretRefs}
              resolvedSecrets={resolvedSecrets}
            />
          </div>
        )}
        <SearchInput
          value={filterQuery}
          onChange={setFilterQuery}
          placeholder="Search response keys or values"
          size="sm"
        />
      </div>

      {/* Scrolls when the window is too short for the inspector's minimum
          height, so the response is never clipped out of reach. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface p-4">
        {errorText && (
          <div className="mb-3">
            <Notice tone="error" title="Error">
              {errorText}
            </Notice>
          </div>
        )}
        <RedirectWarningNotice output={outputRecord} />
        <ExtractorWarningNotice
          status={node.data.executionStatus}
          outcomes={outputRecord?.extractorOutcomes}
        />
        <SnapshotReview
          nodeId={node.id}
          assertions={assertions}
          readActual={(rule) => readSnapshotActual(output, rule)}
        />
        <ValueViolations
          label={snapshotFailed ? "Snapshot differences" : "Schema violations"}
          violations={schemaErrors}
          className="mb-3"
        />
        {scripts.length > 0 && <ScriptOutcomes scripts={scripts} />}
        {/* A response the inspector cannot draw must not close the node
            editor and its unapplied draft. */}
        <div className="flex min-h-80 flex-1 flex-col">
          <ErrorBoundary name="response inspector">
            <ResponseInspector
              response={response}
              filterQuery={filterQuery}
              {...(metadata ? { metadata } : {})}
              {...(rawBody !== undefined ? { rawBody } : {})}
              {...(sentCookies ? { sentCookies } : {})}
              {...sentRequestProps(outputRecord)}
              {...(extractors ? { extractors } : {})}
              {...(onAddExtractor ? { onAddExtractor } : {})}
              {...(onRemoveExtractor ? { onRemoveExtractor } : {})}
            />
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
