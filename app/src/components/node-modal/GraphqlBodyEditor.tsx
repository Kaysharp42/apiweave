import { jsonObjectTemplateProblem } from "../../utils/jsonObjectTemplateProblem";
import { CodeField } from "./CodeField";
import { MonoInputField } from "./MonoInputField";
import { bodyPatcher } from "./bodyPatcher";
import type { GraphqlBody, GraphqlBodyEditorProps } from "../../types";

/** A GraphQL request: the query, its variables as JSON, and an optional operation name. */
export function GraphqlBodyEditor({
  graphql,
  onChange,
}: GraphqlBodyEditorProps) {
  const current: GraphqlBody = graphql ?? { query: "" };
  const update = bodyPatcher(current, onChange);
  const variables = current.variables ?? "";
  return (
    <div className="space-y-4">
      <CodeField
        label="Query"
        hint="Sent as JSON {query, variables, operationName}, or as query parameters for GET. A response with an errors array still answers 200: assert response.body.errors not exists to fail on it."
        language="graphql"
        height={288}
        value={current.query}
        onChange={(query) => update({ query })}
      />
      <CodeField
        label="Variables"
        hint='A JSON object. A placeholder standing alone, as in "id": {{variables.userId}}, is inserted as a value.'
        error={jsonObjectTemplateProblem(variables)}
        language="json"
        height={160}
        value={variables}
        onChange={(next) => update({ variables: next })}
      />
      <MonoInputField
        label="Operation name"
        hint="Optional: which operation to run when the query defines several."
        value={current.operationName ?? ""}
        onChange={(operationName) => update({ operationName })}
      />
    </div>
  );
}
