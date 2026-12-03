import { lazy, Suspense, useCallback, type ComponentType } from "react";
import { Allotment } from "allotment";
import "allotment/dist/style.css";
import { PanelRightClose } from "lucide-react";
import { WorkflowProvider } from "../../contexts/WorkflowContext";
import { Spinner } from "../atoms/Spinner";
import { Panel } from "../molecules/Panel";
import { PanelTabs } from "../molecules/PanelTabs";
import { IconButton } from "../atoms/IconButton";
import type { TabItem, WorkspaceCanvasPaneProps } from "../../types";

// The canvas is the screen, but it is not the launch screen: a session with no
// tab open shows the workflow list and never mounts it. Keeping it (and the
// right-panel inspectors) behind its own chunk means the shell can paint before
// ReactFlow and the node family are parsed.
const WorkflowCanvas = lazy(() => import("../WorkflowCanvas"));

// Labels only: the panel's 280px minimum has to fit the tabs beside the
// collapse control, so no icon takes the label's room (owner, 2026-12-01).
const panelTabs: TabItem[] = [
  { key: "variables", label: "Variables" },
  { key: "dynamic", label: "Functions" },
  { key: "runs", label: "Runs" },
];

// One body per panel tab, keyed like `panelTabs`.
const PANEL_BODIES: Readonly<Record<string, ComponentType>> = {
  variables: lazy(() => import("../VariablesPanel")),
  dynamic: lazy(() => import("../DynamicFunctionsHelper")),
  runs: lazy(() => import("../RunsPanel")),
};

/**
 * The canvas of the active tab and its resizable right panel.
 *
 * Split from `Workspace` so the tab shell — the tab bar, the launch screen and
 * the dialogs — is not also a wall of Allotment and panel layout.
 */
export function WorkspaceCanvasPane({
  tab,
  showVariablesPanel,
  onShowVariablesPanel,
  activePanelTab,
  onActivePanelTabChange,
}: WorkspaceCanvasPaneProps) {
  const PanelBody = PANEL_BODIES[activePanelTab];

  // The canvas asks for the Runs tab when a run is selected or a jump lands;
  // opening the panel and choosing the tab are one act for that request.
  const openRunsPanel = useCallback(() => {
    onActivePanelTabChange("runs");
    onShowVariablesPanel(true);
  }, [onActivePanelTabChange, onShowVariablesPanel]);

  return (
    <WorkflowProvider
      key={tab.id}
      workflowId={tab.id}
      initialWorkflow={tab.draft ?? tab.workflow}
    >
      <div className="flex-1 overflow-hidden">
        <Allotment className="h-full">
          <Allotment.Pane>
            <div className="h-full w-full">
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center">
                    <Spinner size="lg" />
                  </div>
                }
              >
                <WorkflowCanvas
                  workflowId={tab.id}
                  workflow={tab.workflow}
                  draft={tab.draft}
                  isPanelOpen={showVariablesPanel}
                  showVariablesPanel={showVariablesPanel}
                  onShowVariablesPanel={onShowVariablesPanel}
                  onOpenRunsPanel={openRunsPanel}
                />
              </Suspense>
            </div>
          </Allotment.Pane>

          {showVariablesPanel && (
            <Allotment.Pane preferredSize={320} minSize={280}>
              <Panel
                docked
                className="border-l border-border"
                header={
                  // One row: the tab strip (it shrinks and scrolls sideways at
                  // the panel's 280px minimum) and the collapse control, which
                  // keeps its width. The header's shared `px-4 gap-3` becomes
                  // this panel's `px-3 gap-2` so three labels fit at 280px.
                  <div className="-mx-1 flex min-w-0 flex-1 items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <PanelTabs
                        textOnly
                        tabs={panelTabs}
                        activeTab={activePanelTab}
                        onTabChange={onActivePanelTabChange}
                      />
                    </div>
                    <IconButton
                      tooltip="Collapse panel"
                      size="xs"
                      onClick={() => onShowVariablesPanel(false)}
                    >
                      <PanelRightClose className="w-4 h-4" />
                    </IconButton>
                  </div>
                }
              >
                <Suspense
                  fallback={
                    <div className="flex justify-center p-4">
                      <Spinner />
                    </div>
                  }
                >
                  {PanelBody !== undefined && <PanelBody />}
                </Suspense>
              </Panel>
            </Allotment.Pane>
          )}
        </Allotment>
      </div>
    </WorkflowProvider>
  );
}
