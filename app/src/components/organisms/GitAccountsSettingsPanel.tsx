import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { GitProvider } from "@shared/types/GitProvider";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { EmptyState } from "../molecules/EmptyState";
import { GitAccountRow } from "../molecules/GitAccountRow";
import { GitCliState } from "../molecules/GitCliState";
import { Notice } from "../molecules/Notice";
import { RowList } from "../molecules/RowList";
import { GitSignInDialog } from "./GitSignInDialog";
import { useGitAccounts } from "../../hooks/useGitAccounts";
import { useGitAccountWorkspaces } from "../../hooks/useGitAccountWorkspaces";
import { git } from "../../utils/apiweaveClient";
import {
  GIT_PROVIDERS,
  gitAccountKey,
  groupGitAccountsByHost,
} from "../../utils/gitAccounts";
import type { GitHostCliCardProps } from "../../types";
import { appName } from "@shared/utils/appName";

type CliCardActionsProps = Pick<
  GitHostCliCardProps,
  "cli" | "onSignIn" | "onRefresh" | "refreshing"
>;

function CliCardActions({
  cli,
  onSignIn,
  onRefresh,
  refreshing = false,
}: CliCardActionsProps) {
  return (
    <>
      {onRefresh !== undefined && (
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
          loading={refreshing}
          disabled={refreshing}
          onClick={onRefresh}
        >
          Refresh
        </Button>
      )}
      <Button
        size="sm"
        variant="secondary"
        disabled={cli?.missing !== false}
        onClick={onSignIn}
      >
        Sign in…
      </Button>
    </>
  );
}

type CliAccountsProps = Pick<
  GitHostCliCardProps,
  "provider" | "cli" | "groups" | "usedBy"
>;

/** The card's body: the CLI's problem, if any, and every account it holds. */
function CliAccounts({ provider, cli, groups, usedBy }: CliAccountsProps) {
  const tool = GIT_PROVIDERS[provider];
  const accounts = groups.flatMap((group) => group.accounts);
  const problem = cli !== undefined && !cli.missing ? cli.problem : null;

  return (
    <div className="space-y-3 pt-2">
      {provider === "gitlab" && (
        <p className="px-4 text-xs text-text-secondary">
          glab keeps one account per host. Signing in to a host it already has
          replaces that account, so a second GitLab account needs a different
          host.
        </p>
      )}

      {problem !== null && (
        <div className="px-4">
          <Notice tone="warning">{problem}</Notice>
        </div>
      )}

      <RowList
        empty={
          cli !== undefined && !cli.missing ? (
            <EmptyState
              className="py-6"
              title={`No ${tool.name} account is signed in.`}
              description={`Sign in to sync a workspace with ${tool.name}.`}
            />
          ) : undefined
        }
      >
        {accounts.map((account) => {
          const names = usedBy.get(gitAccountKey(account)) ?? [];
          return (
            <li
              key={gitAccountKey(account)}
              className="flex min-h-11 items-start gap-3 px-4 py-2.5 hover:bg-surface-hover"
            >
              <GitAccountRow
                account={account}
                detail={
                  <p className="text-xs text-text-secondary">
                    {names.length === 0
                      ? "No workspace uses this account."
                      : `Used by ${names.join(", ")}.`}
                  </p>
                }
              />
            </li>
          );
        })}
      </RowList>
    </div>
  );
}

function GitHostCliCard({
  provider,
  cli,
  groups,
  usedBy,
  onSignIn,
  loading = false,
  onRefresh,
  refreshing = false,
}: GitHostCliCardProps) {
  return (
    <div aria-busy={loading ? true : undefined}>
      <Card
        title={GIT_PROVIDERS[provider].cliName}
        description={cli === undefined ? undefined : <GitCliState cli={cli} />}
        headerActions={
          <CliCardActions
            cli={cli}
            onSignIn={onSignIn}
            onRefresh={onRefresh}
            refreshing={refreshing}
          />
        }
        flush
      >
        {loading ? (
          <div className="flex items-center gap-2 px-4 py-3 text-xs text-text-secondary">
            <Spinner size="sm" />
            Checking your GitHub and GitLab sign-ins…
          </div>
        ) : (
          <CliAccounts
            provider={provider}
            cli={cli}
            groups={groups}
            usedBy={usedBy}
          />
        )}
      </Card>
    </div>
  );
}

/**
 * Settings > Git accounts: whether `gh` and `glab` are installed, with where
 * to get them when they are not; every account each is signed in to, and the
 * workspaces that sync as it; and signing in to another. APIWeave stores no
 * account or token itself — this is what the two tools hold.
 */
export function GitAccountsSettingsPanel() {
  const available = git.isAvailable();
  const { accounts, clis, failure, loaded, loading, reload } = useGitAccounts();
  const usedBy = useGitAccountWorkspaces();
  const [signingIn, setSigningIn] = useState<GitProvider | null>(null);

  if (!available) {
    return (
      <Notice tone="warning">
        Git accounts are only available in the desktop app.
      </Notice>
    );
  }

  const groups = groupGitAccountsByHost(accounts);
  return (
    <div className="space-y-4">
      <p className="max-w-[64ch] text-body text-text-secondary">
        {appName()} signs in to GitHub and GitLab with their own command-line
        tools, which keep your tokens in the system keychain. A workspace
        connected to a repository on github.com or a GitLab host can sync as any
        of these accounts.
      </p>

      {/* An alert of its own, before the cards: a list that could not be read at all. */}
      {failure !== null && (
        <Notice tone="error">
          Your gh and glab accounts could not be listed: {failure}
        </Notice>
      )}

      {(["github", "gitlab"] as const).map((provider) => (
        <GitHostCliCard
          key={provider}
          provider={provider}
          cli={clis.find((cli) => cli.provider === provider)}
          groups={groups.filter((group) => group.provider === provider)}
          usedBy={usedBy}
          onSignIn={() => setSigningIn(provider)}
          loading={!loaded}
          onRefresh={provider === "github" ? reload : undefined}
          refreshing={provider === "github" ? loading : false}
        />
      ))}

      {signingIn !== null && (
        <GitSignInDialog
          isOpen
          provider={signingIn}
          defaultHost={GIT_PROVIDERS[signingIn].defaultHost}
          onClose={() => setSigningIn(null)}
          onSignedIn={reload}
        />
      )}
    </div>
  );
}
