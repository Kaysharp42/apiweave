import { useContext } from "react";
import { AppContext } from "../../contexts/AppContext";
import { Card } from "../molecules/Card";
import { Segmented } from "../molecules/Segmented";
import { SettingRow } from "../molecules/SettingRow";
import { SwitchRow } from "../molecules/SwitchRow";
import { Input } from "../atoms/Input";
import useCanvasPrefsStore from "../../stores/CanvasPrefsStore";
import useCanvasSettingsStore from "../../stores/CanvasSettingsStore";
import { CANVAS_LAYOUTS } from "../../constants/CanvasLayouts";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { AppContextType } from "../../types/AppContextType";
import type { CanvasDragMode } from "../../types/CanvasDragMode";
import type { SegmentedOption } from "../../types";
import { offers } from "../../utils/offers";

const DRAG_MODE_OPTIONS: readonly SegmentedOption<CanvasDragMode>[] = [
  { value: "pan", label: "Pan" },
  { value: "select", label: "Box-select" },
];

const LAYOUT_OPTIONS: readonly SegmentedOption<CanvasLayout>[] = (
  Object.keys(CANVAS_LAYOUTS) as CanvasLayout[]
).map((value) => ({ value, label: CANVAS_LAYOUTS[value].name }));

const GRID_MIN = 8;
const GRID_MAX = 96;

/**
 * Editing and canvas interaction preferences. Auto-save belongs here because
 * it is about the editor writing your work as you go, not about the graph
 * itself. The camera lock is deliberately not here — it is a mid-work gesture
 * and lives on the canvas toolbar, where it is reachable without leaving the
 * workflow. The app's theme lives on Settings › Appearance.
 */
export function CanvasSettingsPanel() {
  const { autoSaveEnabled, setAutoSaveEnabled } = useContext(
    AppContext,
  ) as AppContextType;
  const {
    dragMode,
    snapToGrid,
    gridSize,
    wheelZoom,
    tipsEnabled,
    minimapVisible,
    setCanvasPrefs,
  } = useCanvasPrefsStore();
  const { defaultLayout, setDefaultLayout } = useCanvasSettingsStore();

  return (
    <div className="space-y-4">
      <Card title="Saving" flush>
        <SwitchRow
          title="Auto-save"
          description="Save changes automatically about 700 ms after you stop editing."
          checked={autoSaveEnabled}
          onChange={setAutoSaveEnabled}
        />
      </Card>

      <Card
        title="Canvas"
        description="How workflows are arranged, and how the canvas responds to the mouse and trackpad."
        flush
      >
        <div className="divide-y divide-border">
          <SettingRow
            title="Default layout"
            description={offers("agents") ? "Used by the wand, by imports, and by agents that do not choose one." : "Used by the wand and by imports."}
            control={
              <Segmented
                options={LAYOUT_OPTIONS}
                value={defaultLayout}
                onChange={(next) => void setDefaultLayout(next)}
                ariaLabel="Default layout"
              />
            }
          />

          <SettingRow
            title="Left-drag on empty canvas"
            description={
              "Holding space always pans, whichever of these is chosen — so this " +
              "is about which one you get without a modifier. Middle-drag pans " +
              "either way."
            }
            control={
              <Segmented
                options={DRAG_MODE_OPTIONS}
                value={dragMode}
                onChange={(next) => setCanvasPrefs({ dragMode: next })}
                ariaLabel="Left-drag on empty canvas"
              />
            }
          />

          <SwitchRow
            title="Wheel zooms"
            description={
              "On, the scroll wheel zooms the canvas. Off, it pans and zooming " +
              "moves to Ctrl+wheel — which is what a trackpad wants."
            }
            checked={wheelZoom}
            onChange={(next) => setCanvasPrefs({ wheelZoom: next })}
          />

          <SwitchRow
            title="Snap to grid"
            description="Dragged nodes land on the canvas grid instead of anywhere."
            checked={snapToGrid}
            onChange={(next) => setCanvasPrefs({ snapToGrid: next })}
          />

          {snapToGrid && (
            <SettingRow
              title="Grid size"
              description="In canvas pixels. 24 matches the dots you can see."
              control={
                <div className="w-24">
                  <Input
                    type="number"
                    size="sm"
                    min={GRID_MIN}
                    max={GRID_MAX}
                    value={gridSize}
                    aria-label="Grid size"
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      // A blank or nonsense box would otherwise snap every node
                      // to NaN, which puts the whole graph on top of itself.
                      if (!Number.isFinite(next)) return;
                      setCanvasPrefs({
                        gridSize: Math.min(
                          GRID_MAX,
                          Math.max(GRID_MIN, next),
                        ),
                      });
                    }}
                  />
                </div>
              }
            />
          )}

          <SwitchRow
            title="Contextual canvas tips"
            description="Show a shortcut when the current selection unlocks an action."
            checked={tipsEnabled}
            onChange={(next) => setCanvasPrefs({ tipsEnabled: next })}
          />

          <SwitchRow
            title="Show minimap"
            description="An overview of the graph in the bottom-right corner. Off keeps the canvas clear."
            checked={minimapVisible}
            onChange={(next) => setCanvasPrefs({ minimapVisible: next })}
          />
        </div>
      </Card>
    </div>
  );
}
