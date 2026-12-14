import type { PostmanImportResult } from "@shared/types/PostmanImportResult";

export interface PostmanImportedCardProps {
  readonly result: PostmanImportResult;
  /** True when the workflows were added to an existing project. */
  readonly toExisting: boolean;
}
