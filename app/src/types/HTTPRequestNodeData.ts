import type { NodeStatus } from "./NodeStatus";
import type { HttpMethod } from "@shared/types/HttpMethod";
import type { FileUpload } from "./FileUpload";
import type { KeyValuePair } from "@shared/types/KeyValuePair";
import type { SchemaWarning } from "./SchemaWarning";
import type { HttpAttempt } from "@shared/types/HttpAttempt";
import type { ExtractorOutcome } from "@shared/types/ExtractorOutcome";

export interface HTTPRequestNodeData {
  label?: string;
  executionStatus?: NodeStatus;
  executionResult?: {
    body?: string | Record<string, unknown>;
    statusCode?: number;
    duration?: number;
    responseTimeMs?: number;
    responseSizeBytes?: number;
    contentType?: string;
    bodyFormat?: string;
    cookies?: Record<string, string>;
    error?: string;
    attempts?: readonly HttpAttempt[];
    extractorOutcomes?: readonly ExtractorOutcome[];
  };
  config?: {
    method?: HttpMethod;
    url?: string;
    queryParams?: string | KeyValuePair[];
    pathVariables?: string | KeyValuePair[];
    headers?: string | KeyValuePair[];
    cookies?: string | KeyValuePair[];
    body?: string;
    bodyType?: "json" | "form-data" | "raw" | "none";
    timeout?: number;
    extractors?: Record<string, string>;
    fileUploads?: FileUpload[];
  };
  schemaRefreshWarning?: SchemaWarning;
}
