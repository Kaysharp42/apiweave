import type { GraphqlBody } from "@shared/types/GraphqlBody";

export interface GraphqlBodyEditorProps {
  readonly graphql: GraphqlBody | undefined;
  readonly onChange: (graphql: GraphqlBody) => void;
}
