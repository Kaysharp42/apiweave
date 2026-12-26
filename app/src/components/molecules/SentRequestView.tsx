import { useState } from "react";
import { Copy, FileCode, ListFilter, Send } from "lucide-react";
import type { SentFormField } from "@shared/types/SentFormField";
import type { ResponseInspectorProps } from "../../types";
import { formatBytes } from "../../utils/formatBytes";
import { Badge } from "../atoms/Badge";
import { IconButton } from "../atoms/IconButton";
import { Card } from "./Card";
import { NameValueTable } from "./NameValueTable";

type ShownRequest = NonNullable<ResponseInspectorProps["request"]>;

function CopyText({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };
  return (
    <IconButton
      tooltip={copied ? "Copied" : label}
      size="sm"
      onClick={() => void copy()}
    >
      <Copy className="h-4 w-4" />
    </IconButton>
  );
}

function fieldValue(field: SentFormField): string {
  if (field.fileName === undefined) return field.value ?? "";
  const type = field.type ? `${field.type}, ` : "";
  return `${field.fileName} (${type}${formatBytes(field.sizeBytes)})`;
}

function RequestBody({ request }: { request: ShownRequest }) {
  const { body, binary, bodySizeBytes, headers } = request;
  if (typeof body === "string") {
    return (
      <pre className="max-h-96 overflow-auto rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs text-text-primary whitespace-pre-wrap wrap-break-word shadow-inset">
        {body}
      </pre>
    );
  }
  if (body !== undefined) {
    return (
      <NameValueTable
        rows={body.map((field) => [field.name, fieldValue(field)] as const)}
      />
    );
  }
  if (binary) {
    const type = Object.entries(headers).find(
      ([name]) => name.toLowerCase() === "content-type",
    )?.[1];
    return (
      <p className="text-body text-text-secondary">
        Binary body{type ? ` (${type})` : ""}, {formatBytes(bodySizeBytes)}. Its
        contents are not kept.
      </p>
    );
  }
  return <p className="text-body text-text-secondary">No body was sent.</p>;
}

/** What a run really sent for one step, with credentials already hidden: the "request" tab. */
export function SentRequestView({
  tab,
  request,
}: {
  tab: string;
  request: ResponseInspectorProps["request"];
}) {
  if (tab !== "request" || !request) return null;
  return <SentRequest request={request} />;
}

function SentRequest({ request }: { request: ShownRequest }) {
  const headers = Object.entries(request.headers);
  const { body, redirectedTo } = request;
  const bodyText =
    typeof body === "string"
      ? body
      : body?.map((field) => `${field.name}: ${fieldValue(field)}`).join("\n");

  return (
    <div className="space-y-4">
      <Card title="Sent request" icon={Send} headingLevel={3}>
        <p className="font-mono text-xs break-all text-text-primary">
          {request.method} {request.url}
        </p>
        {redirectedTo && (
          <p className="mt-2 text-xs break-all text-text-secondary">
            Redirected. The headers and body below are those of the last request:{" "}
            <span className="font-mono text-text-primary">
              {redirectedTo.method} {redirectedTo.url}
            </span>
          </p>
        )}
      </Card>
      <Card
        title={`Request headers (${headers.length})`}
        icon={ListFilter}
        headingLevel={3}
        headerActions={
          <CopyText
            label="Copy request headers"
            text={headers
              .map(([name, value]) => `${name}: ${value}`)
              .join("\n")}
          />
        }
      >
        <NameValueTable rows={headers} />
      </Card>
      <Card
        title="Request body"
        icon={FileCode}
        headingLevel={3}
        {...(bodyText === undefined
          ? {}
          : {
              headerActions: (
                <CopyText label="Copy request body" text={bodyText} />
              ),
            })}
      >
        {request.truncated && (
          <Badge variant="warning" size="sm" className="mb-2">
            Body truncated to first 1 MB
          </Badge>
        )}
        <RequestBody request={request} />
      </Card>
    </div>
  );
}
