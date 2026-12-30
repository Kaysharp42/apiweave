import { Save } from "lucide-react";
import { RunWaitingLine } from "../molecules/RunWaitingLine";
import { CanvasToolbarButton } from "./CanvasToolbarButton";
import { CanvasToolbarDivider } from "./CanvasToolbarDivider";
import { CanvasToolbarEnvironmentPicker } from "./CanvasToolbarEnvironmentPicker";
import { CanvasToolbarRefreshButton } from "./CanvasToolbarRefreshButton";
import { CanvasToolbarRecordControl } from "./CanvasToolbarRecordControl";
import { CanvasToolbarRunControls } from "./CanvasToolbarRunControls";
import { CanvasToolbarSecondaryActions } from "./CanvasToolbarSecondaryActions";
import { CanvasToolbarStructureActions } from "./CanvasToolbarStructureActions";
import { AgentLaunchButton } from "./AgentLaunchButton";
import { useOpenAgentSession } from "../../hooks/useAgentDockControls";
import { useToolbarDensity } from "../../hooks/useToolbarDensity";
import { shortcutLabel } from "../../constants/keyboardShortcuts";
import type { CanvasToolbarProps } from "../../types";
import { toolbarSlots } from "./canvasToolbarUtils";

const EMPTY_ENVIRONMENTS: Array<{ environmentId: string; name: string }> = [];
const EMPTY_RESUME_OPTIONS: NonNullable<CanvasToolbarProps["resumeOptions"]> =
  [];

export function CanvasToolbar({
  onSave,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onGroup,
  onUngroup,
  canGroup,
  canUngroup,
  onRuns,
  onMoveToProject,
  onBrowserSettings,
  onVersionHistory,
  onJsonEditor,
  onImport,
  onCommandPalette,
  onRun,
  onRunWithData,
  onLoad,
  onCancel,
  onRerunFailed,
  onRunFromFailedNode,
  isRunning = false,
  waitingFor = null,
  iteration = null,
  environments = EMPTY_ENVIRONMENTS,
  selectedEnvironment,
  onEnvironmentChange,
  onEnvironmentSettings,
  onRefreshSwagger,
  isSwaggerRefreshing = false,
  hasOpenApiSource = false,
  workflowId,
  resumeOptions = EMPTY_RESUME_OPTIONS,
  isResumeLoading = false,
  recording,
}: CanvasToolbarProps) {
  const openAgentSession = useOpenAgentSession();

  const { trackRef, barRef, density } = useToolbarDensity();
  const safeResumeOptions = resumeOptions ?? EMPTY_RESUME_OPTIONS;
  const showLabels = density === "labels";
  const {
    showSecondaryInline,
    showRunsInline,
    showStructureInline,
    showEnvironmentLabel,
  } = toolbarSlots(density);

  return (
    // Two elements, because this bar has to know how much room it was given.
    // The track spans the canvas and is what gets measured; the bar centres
    // inside it and never wraps.
    //
    // It used to be one absolutely positioned, centred, `flex-wrap` div, and
    // both halves of that were wrong. Wrapping put a second row over the
    // canvas, which silently invalidates `CanvasToolbarBand` — the run camera
    // reads that constant to avoid framing a node underneath this bar.
    // Reaching for `lg:` to collapse the labels asked the *viewport* how wide
    // it was, so opening the agent panel narrowed the canvas without ever
    // tripping the breakpoint: full labels, half the room, second row.
    //
    // `pointer-events-none` on the track so the canvas underneath it stays
    // draggable; the bar puts them back for itself.
    <div
      ref={trackRef}
      className="absolute top-3 inset-x-3 z-20 pointer-events-none flex flex-col items-center gap-1.5"
    >
      <div
        ref={barRef}
        className="pointer-events-auto flex max-w-full min-w-0 flex-nowrap items-center gap-1.5 bg-surface-float px-2 py-1.5 shadow-float rounded-(--aw-radius-lg)"
        role="toolbar"
        aria-label="Workflow actions"
        data-density={density}
      >
        <div className="flex shrink-0 items-center">
          <CanvasToolbarButton
            icon={Save}
            label="Save"
            onClick={onSave}
            tooltip={`Save workflow (${shortcutLabel("save")})`}
            showLabel={showLabels}
          />
        </div>

        <CanvasToolbarDivider />

        {showStructureInline && (
          <CanvasToolbarStructureActions
            canUndo={canUndo}
            canRedo={canRedo}
            canGroup={canGroup}
            canUngroup={canUngroup}
            onUndo={onUndo}
            onRedo={onRedo}
            onGroup={onGroup}
            onUngroup={onUngroup}
          />
        )}

        <CanvasToolbarSecondaryActions
          showLabels={showLabels}
          showSecondaryInline={showSecondaryInline}
          showRunsInline={showRunsInline}
          onCommandPalette={onCommandPalette}
          onRuns={onRuns}
          onVersionHistory={onVersionHistory}
          onJsonEditor={onJsonEditor}
          onImport={onImport}
          overflow={{
            showStructureInline,
            showSecondaryInline,
            canUndo,
            canRedo,
            canGroup,
            canUngroup,
            onUndo,
            onRedo,
            onGroup,
            onUngroup,
            onCommandPalette,
            showRunsInline,
            onRuns,
            onJsonEditor,
            onImport,
            onMoveToProject,
            onBrowserSettings,
          }}
        />

        <CanvasToolbarDivider />

        <CanvasToolbarEnvironmentPicker
          environments={environments}
          selectedEnvironment={selectedEnvironment || ""}
          onEnvironmentChange={onEnvironmentChange}
          onEnvironmentSettings={onEnvironmentSettings}
          showLabel={showEnvironmentLabel}
          workflowId={workflowId}
        />

        {hasOpenApiSource && (
          <CanvasToolbarRefreshButton
            onRefreshSwagger={onRefreshSwagger}
            isSwaggerRefreshing={isSwaggerRefreshing}
            showLabel={showLabels}
          />
        )}

        {workflowId !== undefined && workflowId !== "" && (
          <AgentLaunchButton
            scopeKind="workflow"
            scopeId={workflowId}
            className="shrink-0"
            showLabel={showLabels}
            // The workflow view owns the agent panel, so a launch from here runs
            // in it. The store rather than a prop chain: the panel is a sibling
            // column of the canvas, not a child of this toolbar.
            onEmbeddedSession={openAgentSession}
          />
        )}

        <CanvasToolbarDivider />

        <CanvasToolbarRecordControl {...recording} showLabel={showLabels} />

        <CanvasToolbarRunControls
          onRun={onRun}
          onRunWithData={onRunWithData}
          onLoad={onLoad}
          onCancel={onCancel}
          onRerunFailed={onRerunFailed}
          onRunFromFailedNode={onRunFromFailedNode}
          isRunning={isRunning}
          iteration={iteration}
          resumeOptions={safeResumeOptions}
          isResumeLoading={isResumeLoading}
        />
      </div>
      {/* Under the bar, so that long words move no button. */}
      <RunWaitingLine
        waitingFor={waitingFor}
        announce
        className="w-full max-w-xl [&>*]:pointer-events-auto [&>*]:bg-surface-float [&>*]:shadow-float"
      />
    </div>
  );
}
