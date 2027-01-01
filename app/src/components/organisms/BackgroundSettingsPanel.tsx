import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { BackgroundSettings } from "@shared/types/BackgroundSettings";
import { Card } from "../molecules/Card";
import { Notice } from "../molecules/Notice";
import { SwitchRow } from "../molecules/SwitchRow";
import { desktop } from "../../utils/apiweaveClient";
import { appName } from "@shared/utils/appName";

const isLinux = navigator.userAgent.includes("Linux");

/**
 * Keeping APIWeave running with no window open, so the MCP server and git
 * sync stay reachable. Main owns both settings; this only shows and flips them.
 */
export function BackgroundSettingsPanel() {
  const [settings, setSettings] = useState<BackgroundSettings | null>(null);

  useEffect(() => {
    void desktop.getBackground()?.then(setSettings);
  }, []);

  const update = (next: BackgroundSettings) => {
    desktop.setBackground(next).then(setSettings, (error: unknown) => {
      toast.error(
        `Could not change the setting — ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  };

  return (
    <div className="space-y-4">
      <Card title="When the window closes" flush>
        {settings === null && (
          <div className="px-4 pt-2 pb-2">
            <Notice tone="warning">
              These settings are only available in the desktop app.
            </Notice>
          </div>
        )}

        <div className="divide-y divide-border">
          <SwitchRow
            title="Keep running in the tray"
            description={
              "Closing the window hides it to the system tray instead of quitting, " +
              "so agents can still reach the MCP server and schedules can still run. Quit from the tray menu."
            }
            checked={settings?.closeToTray ?? false}
            disabled={settings === null}
            onChange={(next) =>
              settings && update({ ...settings, closeToTray: next })
            }
          />

          <SwitchRow
            title="Open at login"
            description={
              <>
                Start {appName()} hidden in the tray when you sign in.
                {isLinux && (
                  <>
                    {" "}
                    Uses <code>~/.config/autostart</code>. On Hyprland, Sway or
                    another compositor that does not read it, add{" "}
                    <code>exec-once = apiweave --hidden</code> to its config
                    instead.
                  </>
                )}
              </>
            }
            checked={settings?.openAtLogin ?? false}
            disabled={settings === null}
            onChange={(next) =>
              settings && update({ ...settings, openAtLogin: next })
            }
          />
        </div>
      </Card>
    </div>
  );
}
