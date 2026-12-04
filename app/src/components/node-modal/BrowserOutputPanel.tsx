import { Accessibility, Camera, Scale } from "lucide-react";
import { BrowserScreenshot } from "../molecules/BrowserScreenshot";
import { Card } from "../molecules/Card";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { OutputPanelFrame } from "./OutputPanelFrame";
import { createCardIcon } from "./createCardIcon";
import { formatDuration } from "../../utils/formatNodeMetrics";
import type {
  BrowserOutputPanelProps,
  KeyValueItem,
  StatusBadgeProps,
} from "../../types";

const CameraCardIcon = createCardIcon(Camera);
const ScaleCardIcon = createCardIcon(Scale);
const AccessibilityCardIcon = createCardIcon(Accessibility);

function normalizeStatus(status: string): StatusBadgeProps["status"] {
  return status === "running" ||
    status === "success" ||
    status === "error" ||
    status === "warning"
    ? status
    : "idle";
}

/** A browser step's result: what it compared, where the page was, and on failure what the page looked like. */
export function BrowserOutputPanel({
  output,
  executionStatus = "idle",
  workspaceId,
}: BrowserOutputPanelProps) {
  const step = output?.browser;
  const screenshotId = step?.screenshotArtifactId;

  const stepItems: KeyValueItem[] = [
    ...(step?.title !== undefined
      ? [{ label: "Page title", value: step.title }]
      : []),
    ...(step?.url !== undefined
      ? [{ label: "Page address", value: step.url, mono: true, breakAll: true }]
      : []),
    { label: "Duration", value: formatDuration(output?.duration) ?? "–" },
  ];

  const expectedItems: KeyValueItem[] =
    step?.expected !== undefined
      ? [
          {
            label: "Expected",
            value: step.expected,
            mono: true,
            breakAll: true,
          },
          {
            label: "Found",
            value: step.actual ?? "(nothing: the element was not found)",
            mono: true,
            breakAll: true,
          },
        ]
      : [
          {
            label: "Value",
            value: step?.actual ?? "(nothing: the element was not found)",
            mono: true,
            breakAll: true,
          },
        ];

  return (
    <OutputPanelFrame
      title="Step result"
      status={normalizeStatus(executionStatus)}
      empty={
        output === null || output === undefined
          ? {
              title: "No result yet",
              description: "Run the workflow to see what the page did.",
            }
          : null
      }
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        {typeof output?.error === "string" && output.error !== "" ? (
          <Notice tone="error">{output.error}</Notice>
        ) : null}

        <Card flush headingLevel={3}>
          <KeyValueList items={stepItems} />
        </Card>

        {step?.expected !== undefined || step?.actual !== undefined ? (
          <Card
            title={
              step?.expected !== undefined
                ? "Expected and found"
                : "Value read"
            }
            icon={ScaleCardIcon}
            flush
            headingLevel={3}
          >
            <KeyValueList items={expectedItems} />
          </Card>
        ) : null}

        {screenshotId !== undefined && workspaceId ? (
          <Card title="Screenshot" icon={CameraCardIcon} headingLevel={3}>
            <BrowserScreenshot
              workspaceId={workspaceId}
              artifactId={screenshotId}
              expandable
            />
          </Card>
        ) : null}

        {step?.evidenceNote !== undefined ? (
          <p className="text-xs text-text-secondary">{step.evidenceNote}</p>
        ) : null}

        {step?.ariaSnapshot !== undefined ? (
          <Card
            title="Page structure (accessibility tree)"
            icon={AccessibilityCardIcon}
            headingLevel={3}
          >
            <pre className="max-h-96 overflow-auto rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs leading-relaxed text-text-primary whitespace-pre-wrap shadow-inset">
              {step.ariaSnapshot}
            </pre>
          </Card>
        ) : null}

        {step?.detail !== undefined ? (
          <Card
            title="Playwright's message"
            icon={ScaleCardIcon}
            headingLevel={3}
          >
            <pre className="max-h-64 overflow-auto rounded-(--aw-radius-md) bg-well p-3 font-mono text-xs leading-relaxed text-text-secondary whitespace-pre-wrap shadow-inset">
              {step.detail}
            </pre>
          </Card>
        ) : null}
      </div>
    </OutputPanelFrame>
  );
}
