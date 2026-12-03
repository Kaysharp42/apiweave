import { useContext } from "react";
import { AppContext } from "../../contexts/AppContext";
import { Card } from "../molecules/Card";
import { ThemeGallery } from "../molecules/ThemeGallery";
import type { AppContextType } from "../../types/AppContextType";

/**
 * Settings › Appearance: the theme for the whole app.
 *
 * The gallery replaces the old dropdown so the choice is made by sight: each
 * tile paints the theme it offers. The sidebar footer's theme menu offers the
 * same preference as a quick switch without leaving the canvas.
 */
export function AppearanceSettingsPanel() {
  const { darkMode, themePreference, setThemePreference } = useContext(
    AppContext,
  ) as AppContextType;

  return (
    <div className="space-y-4">
      <Card
        title="Theme"
        description="Pick a theme. Follow system switches between Light and Dark with your OS."
      >
        <ThemeGallery
          value={themePreference}
          onChange={setThemePreference}
          darkMode={darkMode}
        />
      </Card>
    </div>
  );
}
