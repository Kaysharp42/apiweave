import { GitCliInstallLink } from "./GitCliInstallLink";
import { GIT_PROVIDERS } from "../../utils/gitAccounts";
import type { GitCliStateProps } from "../../types";
import { appName } from "@shared/utils/appName";

/**
 * Whether a provider's command-line tool is installed and which version, or
 * where to get it when it is not. Inline, because Settings places it on the
 * card's meta line.
 */
export function GitCliState({ cli }: GitCliStateProps) {
  if (cli === undefined) return null;
  const tool = GIT_PROVIDERS[cli.provider];
  if (cli.missing) {
    return (
      <>
        <strong className="font-semibold text-status-warning">
          The {tool.cliName} is not installed.
        </strong>{" "}
        {appName()} signs in to {tool.name} with it. Install it from{" "}
        <GitCliInstallLink provider={cli.provider} />, then restart {appName()}.
        Until then, connect a remote by its URL, signed in with your own git credentials.
      </>
    );
  }
  return (
    <>
      {tool.cliName} {cli.version ?? "(version unknown)"} is installed.
    </>
  );
}
