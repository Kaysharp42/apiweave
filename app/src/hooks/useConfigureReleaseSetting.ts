import { useLocation, useNavigate, useParams } from "react-router";
import type { ReleaseSetting } from "../types/ReleaseSetting";
import type { SettingsReturn } from "../types/SettingsReturn";

/** Opens a setting's page with the way back to the control that opened it. */
export function useConfigureReleaseSetting(
  label: string,
): (setting: ReleaseSetting, focusId: string) => void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { orgSlug = "personal", workspaceSlug = "personal" } = useParams();

  return (setting, focusId) => {
    const returnTo: SettingsReturn = { label, path: pathname, focusId };
    navigate(`/${orgSlug}/${workspaceSlug}/settings/${setting.section}`, {
      state: { returnTo },
    });
  };
}
