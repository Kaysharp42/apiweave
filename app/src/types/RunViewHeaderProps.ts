import type { Ref } from "react";
import type { ReportFormat } from "@shared/types/ReportFormat";
import type { RunViewFacts } from "./RunViewFacts";

/** The run view's heading, figures and actions for one run. */
export interface RunViewHeaderProps {
  readonly runId: string;
  readonly facts: RunViewFacts;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly onRerunFailed: (runId: string, openRerun: boolean) => void;
  readonly onWatch: (runId: string) => void;
  readonly onExport: (runId: string, format: ReportFormat) => void;
  readonly onRequestDelete: (runId: string) => void;
}
