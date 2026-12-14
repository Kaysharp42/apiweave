import type { SentCookie } from "@shared/types/SentCookie";
import type { ApiResponse } from "./ApiResponse";
import type { NodeResultMetadata } from "./NodeResultMetadata";

export interface ResponseInspectorProps {
  response: ApiResponse | null;
  metadata?: NodeResultMetadata;
  rawBody?: string;
  filterQuery?: string;
  /** Cookie names (never values) the request carried. Omit when the run did not record them. */
  sentCookies?: readonly SentCookie[];
  /** Variable name -> extractor path already configured on the node. */
  extractors?: Record<string, string>;
  /** Omit to render the tree without the save-as-variable affordances. */
  onAddExtractor?: (variableName: string, responsePath: string) => void;
  onRemoveExtractor?: (variableName: string) => void;
}
