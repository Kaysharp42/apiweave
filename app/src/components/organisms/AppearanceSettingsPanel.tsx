import { useContext } from "react";
import { AppContext } from "../../contexts/AppContext";
import { Card } from "../molecules/Card";
import { SettingRow } from "../molecules/SettingRow";
import ButtonSelect from "../ButtonSelect";
import { THEME_OPTIONS } from "../../constants/interfaceThemes";
import type { AppContextType } from "../../types/AppContextType";
import type { ThemePreference } from "../../types";

/**
 * Settings › Appearance: the theme for the whole app.
 *
 * The five named themes past dark restyle the dark palette; `system` follows
 * the OS. The sidebar footer's theme menu offers the same choice as a quick
 * switch without leaving the canvas.
 */
export function AppearanceSettingsPanel() {
  const { themePreference, setThemePreference } = useContext(
    AppContext,
  ) as AppContextType;

  return (
    <div className="space-y-4">
      <Card title="Theme" flush>
        <SettingRow
          title="Theme"
          description={
            "Follow system switches with your OS light or dark setting. A named " +
            "theme stays put."
          }
          control={
            <ButtonSelect
              label="Theme"
              options={THEME_OPTIONS}
              value={themePreference}
              onChange={(value: string) =>
                setThemePreference(value as ThemePreference)
              }
              containerClass="w-56"
            />
          }
        />
      </Card>
    </div>
  );
}
