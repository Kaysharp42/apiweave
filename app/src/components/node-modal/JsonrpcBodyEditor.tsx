import { SwitchRow } from "../molecules/SwitchRow";
import { CodeField } from "./CodeField";
import { MonoInputField } from "./MonoInputField";
import { bodyPatcher } from "./bodyPatcher";
import type { JsonrpcBody, JsonrpcBodyEditorProps } from "../../types";

/**
 * Why `text` is not a JSON value template (object or array), or undefined
 * (empty is fine). Placeholders stand in for a value, so they are filled with
 * one before parsing.
 */
function jsonValueTemplateProblem(text: string): string | undefined {
  if (!text.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(text.replace(/\{\{[^}]+\}\}/g, "0"));
    return parsed !== null && typeof parsed === "object"
      ? undefined
      : "Must be a JSON object or array";
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid JSON";
  }
}

/** A JSON-RPC 2.0 request: the method, its params as JSON, and a notification flag. */
export function JsonrpcBodyEditor({
  jsonrpc,
  allowRpcError,
  onChange,
  onAllowRpcErrorChange,
}: JsonrpcBodyEditorProps) {
  const current: JsonrpcBody = jsonrpc ?? { method: "" };
  const paramsProblem = jsonValueTemplateProblem(current.params ?? "");
  const update = bodyPatcher(current, onChange);
  return (
    <div className="space-y-4">
      <MonoInputField
        label="Method"
        hint='The JSON-RPC method to invoke, e.g. "subtract" or "eth_blockNumber". Placeholders are substituted.'
        value={current.method}
        onChange={(method) => update({ method })}
        placeholder="eth_blockNumber"
      />
      <CodeField
        label="Params"
        hint='A JSON object (by name) or array (by position). A placeholder standing alone, as in "id": {{variables.userId}}, is inserted as a value. Leave empty for a method that takes none.'
        error={paramsProblem}
        language="json"
        height={200}
        value={current.params ?? ""}
        onChange={(params) => update({ params })}
      />
      {/* These two are `bare` on purpose: they sit in the padded Request body
          card, not a `Card flush`, so a row's own px-4/py-3 would double the
          card's inset and its hover would paint an inner band. Each switch
          keeps its own `aria-label`. */}
      <SwitchRow
        bare
        title="Send as a notification"
        description="A notification omits the id member, and the server sends no response. Turn this on for fire-and-forget calls."
        checked={current.notification ?? false}
        onChange={(notification) => update({ notification })}
      />
      <SwitchRow
        bare
        title="Allow error responses"
        description="By default a JSON-RPC response carrying an error member fails the node. Turn this on to let it pass, then assert response.body.error.code and response.body.error.message."
        checked={allowRpcError}
        onChange={onAllowRpcErrorChange}
      />
    </div>
  );
}
