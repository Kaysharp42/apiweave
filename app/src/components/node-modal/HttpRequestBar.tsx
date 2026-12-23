import { TemplateInput } from "../molecules/TemplateAutocomplete";
import ButtonSelect from "../ButtonSelect";
import type { HttpMethod } from "@shared/types/HttpMethod";
import { HttpMethodSchema } from "@shared/zod-schemas/HttpMethodSchema";
import type { NodeModalHTTPRequestConfig, SelectOption } from "../../types";

const HTTP_METHOD_OPTIONS: SelectOption[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
].map((method) => ({ label: method, value: method }));

function isHttpMethod(value: string): value is HttpMethod {
  return HttpMethodSchema.safeParse(value).success;
}

/** The method picker and URL field above an HTTP node's tabs. */
export function HttpRequestBar({
  config,
  onPatch,
}: {
  config: NodeModalHTTPRequestConfig;
  onPatch: (patch: Partial<NodeModalHTTPRequestConfig>) => void;
}) {
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <ButtonSelect
        options={HTTP_METHOD_OPTIONS}
        value={config.method ?? "GET"}
        onChange={(method) => {
          if (isHttpMethod(method)) onPatch({ method });
        }}
        buttonClass="font-mono font-semibold"
        containerClass="w-28 shrink-0"
      />
      <TemplateInput
        value={config.url || ""}
        onValueChange={(url) => onPatch({ url })}
        placeholder="https://api.example.com/{{variables.resourceId}}"
        aria-label="Request URL"
        className="font-mono"
      />
    </div>
  );
}
