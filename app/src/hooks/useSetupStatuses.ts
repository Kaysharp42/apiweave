import { useContext, useEffect, useState } from "react";
import { Circle, CircleAlert, CircleCheck, HardDrive, Palette } from "lucide-react";
import { THEME_LABELS } from "../constants/interfaceThemes";
import { AppContext } from "../contexts/AppContext";
import { useWorkspace } from "../contexts/WorkspaceContext";
import type { SetupStatus } from "../types/SetupStatus";
import { git, mcp } from "../utils/apiweaveClient";
import { describeGitSync } from "../utils/gitSync";
import { useGitAccounts } from "./useGitAccounts";
import { useWorkspaceGitStatus } from "./useWorkspaceGitStatus";

const open = (text: string): SetupStatus => ({ icon: Circle, text, intent: "muted" });
const done = (text: string): SetupStatus => ({ icon: CircleCheck, text, intent: "success" });
/** The read failed: the row says so, unlike one still being read, and its page says why. */
const unavailable: SetupStatus = { icon: CircleAlert, text: "Status unavailable", intent: "muted" };

/** Server off or on, and how many clients have APIWeave in their config. Never a live connection. */
function useAgentStatus(): SetupStatus | null {
  const [status, setStatus] = useState<SetupStatus | null>(null);

  useEffect(() => {
    if (!mcp.isAvailable()) return;
    let live = true;
    const read = async (): Promise<SetupStatus> => {
      if (!(await mcp.getStatus()).running) return open("Server off");
      const { clients } = await mcp.listAgentConnections();
      const count = clients.filter((client) => client.state === "connected").length;
      if (count > 0) return done(`${count} ${count === 1 ? "client" : "clients"} configured`);
      const outdated = clients.some((client) => client.state === "outdated");
      return open(`Server on · ${outdated ? "client entry out of date" : "no client configured"}`);
    };
    read().then(
      (next) => live && setStatus(next),
      () => live && setStatus(unavailable),
    );
    return () => {
      live = false;
    };
  }, []);

  return status;
}

function useAccountStatus(): SetupStatus | null {
  const { accounts, clis, failure, loaded } = useGitAccounts();
  if (!git.isAvailable() || !loaded) return null;
  if (failure !== null) return unavailable;

  const usable = accounts.filter((account) => account.problem === null);
  if (usable.length > 0) return done(`Signed in as ${usable.map((account) => account.login).join(", ")}`);
  if (accounts.length > 0) return open("Sign-in needs attention");
  // An installed tool that could not answer leaves it unknown whether anyone is signed in.
  if (clis.some((cli) => !cli.missing && cli.problem !== null)) return unavailable;
  // One of the two tools is enough to sign in with.
  return open(clis.every((cli) => cli.missing) ? "GitHub or GitLab CLI needed" : "Not signed in");
}

function useSyncStatus(): SetupStatus | null {
  const { currentWorkspace } = useWorkspace();
  const { status, error } = useWorkspaceGitStatus(currentWorkspace?.workspaceId ?? null);
  if (status === null) return error === null ? null : unavailable;
  if (!status.tracked) return { icon: HardDrive, text: "Local only", intent: "muted" };

  const view = describeGitSync(status);
  if (view.kind === "synced") return done(view.label);
  return {
    icon: view.icon ?? HardDrive,
    text: view.kind === "local" ? "Tracked locally" : view.label,
    intent: view.intent,
  };
}

/** Where each setup step stands, by the settings section it opens; null while it is not known. */
export function useSetupStatuses(): Readonly<Record<string, SetupStatus | null>> {
  const { themePreference } = useContext(AppContext);
  return {
    appearance: { icon: Palette, text: THEME_LABELS[themePreference], intent: "muted" },
    "mcp-server": useAgentStatus(),
    "git-accounts": useAccountStatus(),
    "version-history": useSyncStatus(),
  };
}
