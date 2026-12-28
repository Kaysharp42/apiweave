import { CodeFolderCard } from "./CodeFolderCard";
import { useState, type ReactNode } from "react";
import type { GitAccount } from "@shared/types/GitAccount";
import type { GitAccountRef } from "@shared/types/GitAccountRef";
import type { GitCreatedRepository } from "@shared/types/GitCreatedRepository";
import type { GitProvider } from "@shared/types/GitProvider";
import type { GitUntrackLoss } from "@shared/types/GitUntrackLoss";
import type { WorkspaceGitCommitRequest } from "@shared/types/WorkspaceGitCommitRequest";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { GitAccountPicker } from "../molecules/GitAccountPicker";
import { GitAuthorForm } from "./GitAuthorForm";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { SwitchRow } from "../molecules/SwitchRow";
import { CreateRepositoryDialog } from "./CreateRepositoryDialog";
import { MergeView } from "./MergeView";
import { GitRemotePicker } from "./GitRemotePicker";
import { RemoteBranchChooser } from "./RemoteBranchChooser";
import { GitSignInButtons } from "./GitSignInButtons";
import { GitSyncDialogs } from "./GitSyncDialogs";
import { GitSyncStatusCard } from "./GitSyncStatusCard";
import { useGitAccounts } from "../../hooks/useGitAccounts";
import { useGitSyncActions } from "../../hooks/useGitSyncActions";
import { useWorkspaceGitStatus } from "../../hooks/useWorkspaceGitStatus";
import useSidebarStore from "../../stores/SidebarStore";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { git } from "../../utils/apiweaveClient";
import { GIT_PROVIDERS } from "../../utils/gitAccounts";
import { untrackWarning } from "../../utils/gitSync";
import { HTTPS_REMOTE, errorText, httpsHost } from "../../utils/gitRemote";
import {
  connectFailedMessage,
  remoteForRepository,
} from "../../utils/gitRepositories";
import type {
  GitRemoteSelection,
  GitRepositoryCreation,
  GitRepositoryDraft,
  KeyValueItem,
  PanelMessage,
  RemoteAccountProps,
  RemoteSectionProps,
  VersionHistoryDialogsProps,
  VersionHistoryPanelBodyProps,
  WorkflowListItem,
} from "../../types";
import { offers } from "../../utils/offers";

interface UntrackedProps {
  readonly busy: boolean;
  readonly onTrack: () => void;
}

function Untracked({ busy, onTrack }: UntrackedProps) {
  return (
    <Card
      title="Track this workspace"
      footer={
        <Button variant="primary" loading={busy} onClick={onTrack}>
          Track this workspace
        </Button>
      }
    >
      <p className="text-body text-text-secondary">
        Keep every change to this workspace as a commit in a local git
        repository, browsable with any git tool. Secret values never leave this
        device.
      </p>
    </Card>
  );
}

/** The remote's host, unless it is the other provider's own — then the provider's default. */
function signInHost(provider: GitProvider, remote: string | null): string {
  const other =
    GIT_PROVIDERS[provider === "github" ? "gitlab" : "github"].defaultHost;
  return remote === null || remote === other
    ? GIT_PROVIDERS[provider].defaultHost
    : remote;
}

/**
 * Which account a connected `https://` remote is reached as, signing in to
 * another, and why gh or glab could not say, when they could not. An SSH
 * remote signs in with the user's SSH key, so it is offered no account. A
 * bound account stays shown even when no tool lists it any more, and one
 * just signed in to is offered, not chosen: the change is the user's.
 */
function RemoteAccount({
  remoteUrl,
  value,
  onChange,
  busy,
  accounts: feed,
}: RemoteAccountProps) {
  const { accounts, clis, problems, reload } = feed;
  if (!HTTPS_REMOTE.test(remoteUrl) || !offers("accounts")) return null;
  return (
    <>
      {(accounts.length > 0 || value !== null) && (
        <GitAccountPicker
          accounts={accounts}
          host={httpsHost(remoteUrl)}
          value={value}
          onChange={onChange}
          disabled={busy}
        />
      )}
      {problems.map((problem) => (
        <Notice key={problem} tone="warning">
          {problem}
        </Notice>
      ))}
      <GitSignInButtons
        clis={clis}
        disabled={busy}
        hostFor={(provider) => signInHost(provider, httpsHost(remoteUrl))}
        onSignedIn={reload}
      />
    </>
  );
}

type ConnectRemoteFormProps = Pick<
  RemoteSectionProps,
  "branch" | "busy" | "prefill" | "accounts" | "onConnect" | "onCreateRepository"
>;

/** The connect form of a workspace with no remote: pick a repository, then a branch. */
function ConnectRemoteForm({
  branch,
  busy,
  prefill,
  accounts,
  onConnect,
  onCreateRepository,
}: ConnectRemoteFormProps) {
  const [selection, setSelection] = useState<GitRemoteSelection | null>(
    prefill,
  );
  const [connectBranch, setConnectBranch] = useState("");

  const chooseRemote = (next: GitRemoteSelection | null): void => {
    setSelection(next);
    setConnectBranch("");
  };

  return (
    <form
      className="space-y-3 border-t border-border px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (selection !== null)
          onConnect(
            selection.url,
            selection.account,
            connectBranch === "" ? undefined : connectBranch,
          );
      }}
    >
      <GitRemotePicker
        mode="connect"
        initial={prefill}
        accounts={accounts}
        onChange={chooseRemote}
        onCreateRepository={onCreateRepository}
        disabled={busy}
      />
      {selection !== null && (
        <RemoteBranchChooser
          key={selection.url}
          selection={selection}
          branch={connectBranch}
          ownBranch={branch}
          hint="The branch this workspace syncs with. Choose another when the repository keeps this workspace on it."
          disabled={busy}
          onBranchChange={setConnectBranch}
        />
      )}
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        disabled={selection === null}
      >
        Connect to remote
      </Button>
    </form>
  );
}

type RemoteFooterProps = Pick<
  RemoteSectionProps,
  "busy" | "onSwitchBranch" | "onDisconnect"
> & { readonly hasRemote: boolean };

function RemoteFooter({
  hasRemote,
  busy,
  onSwitchBranch,
  onDisconnect,
}: RemoteFooterProps) {
  return (
    <>
      <Button variant="ghost" disabled={busy} onClick={onSwitchBranch}>
        Switch branch…
      </Button>
      {hasRemote && (
        <Button
          variant="ghost"
          intent="error"
          disabled={busy}
          onClick={onDisconnect}
        >
          Disconnect
        </Button>
      )}
    </>
  );
}

/**
 * The remote and its branch; for a workspace with none, the connect form —
 * Account, then Repository or Create repository…, or Use a URL instead — and
 * for a connected one, its account and Disconnect.
 */
function RemoteSection(props: RemoteSectionProps) {
  const { remoteUrl, branch, account, busy } = props;

  const items: KeyValueItem[] = [
    ...(remoteUrl === null
      ? []
      : [{ label: "Remote", value: remoteUrl, mono: true, breakAll: true }]),
    { label: "Branch", value: branch, mono: true },
  ];
  const accountFor =
    remoteUrl !== null && HTTPS_REMOTE.test(remoteUrl) ? remoteUrl : null;

  return (
    <Card
      title="Remote"
      flush
      footer={
        <RemoteFooter
          hasRemote={remoteUrl !== null}
          busy={busy}
          onSwitchBranch={props.onSwitchBranch}
          onDisconnect={props.onDisconnect}
        />
      }
    >
      <KeyValueList items={items} />
      {remoteUrl === null ? (
        <ConnectRemoteForm
          branch={branch}
          busy={busy}
          prefill={props.prefill}
          accounts={props.accounts}
          onConnect={props.onConnect}
          onCreateRepository={props.onCreateRepository}
        />
      ) : (
        accountFor !== null && (
          <div className="space-y-3 border-t border-border px-4 py-3">
            <RemoteAccount
              remoteUrl={accountFor}
              value={account}
              onChange={props.onChangeAccount}
              busy={busy}
              accounts={props.accounts}
            />
          </div>
        )
      )}
    </Card>
  );
}

interface TrackedProps {
  readonly status: WorkspaceGitStatus;
  readonly busy: boolean;
  readonly apply: (status: WorkspaceGitStatus) => void;
  readonly onToggleMode: () => void;
  readonly onAuthor: (request: WorkspaceGitCommitRequest) => Promise<boolean>;
  /** The remote, its branch and what to do about them: the panel's `RemoteSection`. */
  readonly remote: ReactNode;
  readonly onUntrack: () => void;
}

/** "Checkout, Login, Search and 2 more": up to three names, then the count left. */
function workflowNames(workflows: readonly WorkflowListItem[]): string {
  const shown = workflows
    .slice(0, 3)
    .map((workflow) => workflow.name)
    .join(", ");
  const rest = workflows.length - 3;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

function Tracked({
  status,
  busy,
  apply,
  onToggleMode,
  onAuthor,
  remote,
  onUntrack,
}: TrackedProps) {
  const actions = useGitSyncActions(status, apply);
  const needsAuthor = status.lastError?.code === "identity_missing";
  const workflows = useSidebarStore((state) => state.workflows);
  const inNoProject = workflows.filter(
    (workflow) =>
      workflow.workspaceId === status.workspaceId &&
      workflow.collectionId === null,
  );
  return (
    <div className="space-y-4">
      {inNoProject.length > 0 && (
        <Notice tone="info">
          {`${inNoProject.length} workflow${inNoProject.length === 1 ? " is" : "s are"} in no project, so `}
          <code className="font-mono">apiweave run</code>
          {` leaves ${inNoProject.length === 1 ? "it" : "them"} out: ${workflowNames(inNoProject)}.`}
        </Notice>
      )}
      <Card title="Sync" flush>
        <div className="divide-y divide-border">
          <SwitchRow
            title="Commit automatically"
            description="Commit about 30 seconds after your last edit. Off: commit only when you choose."
            checked={status.mode === "auto"}
            onChange={onToggleMode}
            disabled={busy}
          />
          <div className="px-4 py-3">
            {needsAuthor ? (
              <GitAuthorForm busy={busy} onCommit={onAuthor} />
            ) : (
              <GitSyncStatusCard
                status={status}
                actions={actions}
                alwaysOfferDiscard
              />
            )}
          </div>
        </div>
      </Card>
      {remote}
      {offers("accounts") && <CodeFolderCard workspaceId={status.workspaceId} />}
      <Card
        title="Stop tracking"
        // No body: flush keeps the empty body from padding a gap above the footer.
        flush
        description="Deletes this workspace's local git repository and every commit in it."
        footer={
          <Button
            variant="ghost"
            intent="error"
            disabled={busy}
            onClick={onUntrack}
          >
            Stop tracking…
          </Button>
        }
      />
      <GitSyncDialogs status={status} actions={actions} />
    </div>
  );
}

/** The mode the auto-commit toggle switches to. */
function nextMode(mode: WorkspaceGitStatus["mode"]): "auto" | "manual" {
  return mode === "auto" ? "manual" : "auto";
}

/** The tracked section: its sync card, actions, remote and branch, bound to the panel's `run`. */
function TrackedView(
  props: VersionHistoryPanelBodyProps & { readonly status: WorkspaceGitStatus },
) {
  const status = props.status;
  return (
    <Tracked
      key={status.workspaceId}
      status={status}
      busy={props.busy}
      apply={props.apply}
      onToggleMode={() =>
        void props.run(() =>
          git.setMode(props.workspaceId, nextMode(status.mode)),
        )
      }
      onAuthor={async (request) =>
        (await props.run(() => git.syncNow(props.workspaceId, request)))
          ?.lastError === null
      }
      remote={
        <RemoteSection
          // A repository created but not connected to starts the form over, filled in with it.
          key={props.prefill === null ? "" : props.prefill.url}
          remoteUrl={status.remoteUrl}
          branch={status.branch}
          account={status.account}
          busy={props.busy}
          prefill={props.prefill}
          onConnect={props.connectTo}
          onCreateRepository={props.onCreateRepository}
          onChangeAccount={(account) =>
            void props.run(() => git.setAccount(props.workspaceId, account))
          }
          onDisconnect={props.onDisconnect}
          onSwitchBranch={props.onSwitchBranch}
          accounts={props.accounts}
        />
      }
      onUntrack={props.onUntrack}
    />
  );
}

/**
 * What the panel shows under its title: version history unavailable, the status
 * still loading, a workspace not yet tracked, or the tracked section with its
 * remote.
 */
function PanelBody(props: VersionHistoryPanelBodyProps) {
  if (!props.available) {
    return (
      <Card title="Version history">
        <Notice tone="warning">
          Version history is only available in the desktop app.
        </Notice>
      </Card>
    );
  }
  if (props.status === null) {
    if (props.shownError !== null) return null;
    return (
      <div aria-busy="true">
        <Card title="Version history">
          <div className="flex items-center gap-2">
            <Spinner size="sm" />
            <p className="text-body text-text-secondary">
              Reading this workspace&rsquo;s git status…
            </p>
          </div>
        </Card>
      </div>
    );
  }
  if (props.status.tracked) {
    return <TrackedView {...props} status={props.status} />;
  }
  return (
    <Untracked
      busy={props.busy}
      onTrack={() => void props.run(() => git.track(props.workspaceId))}
    />
  );
}

/** The dialogs the panel raises over itself: create a repository, resolve a merge. */
function VersionHistoryDialogs(props: VersionHistoryDialogsProps) {
  const creation = props.creation;
  return (
    <>
      {creation.step === "dialog" && (
        <CreateRepositoryDialog
          onClose={props.onCloseCreation}
          defaultName={props.workspaceSlug}
          defaultAccount={creation.account}
          accounts={props.accounts}
          {...(props.handedOn === null ? {} : { initialDraft: props.handedOn })}
          onCreated={props.onCreated}
        />
      )}
      {props.merge !== null && (
        <MergeView
          status={props.merge}
          onClose={props.onCloseMerge}
          onStatus={props.onSwitched}
        />
      )}
    </>
  );
}

/**
 * Settings for a workspace's version history (git): track, auto or manual
 * commits, the sync state and what to do about it, the remote and its branch.
 * The state is worded by the same card the header's popover shows.
 */
export function VersionHistoryPanel({
  workspaceId,
  workspaceSlug,
  handedOn = null,
}: {
  readonly workspaceId: string;
  /** What a repository created for the workspace is called unless the user says otherwise. */
  readonly workspaceSlug: string;
  /** The repository Create workspace was going to make before its sync stopped: the dialog starts on it. */
  readonly handedOn?: GitRepositoryDraft | null;
}) {
  const available = git.isAvailable();
  const {
    status,
    error: loadError,
    apply,
  } = useWorkspaceGitStatus(workspaceId);
  // One list of accounts for the page: a sign-in in the dialog is one the picker can use straight away.
  const accounts = useGitAccounts();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<PanelMessage | null>(null);
  const [creation, setCreation] = useState<GitRepositoryCreation>(
    handedOn === null
      ? { step: "idle" }
      : { step: "dialog", account: handedOn.account as GitAccount },
  );

  const [confirming, setConfirming] = useState<"untrack" | "disconnect" | null>(
    null,
  );
  const [untrackLoss, setUntrackLoss] = useState<GitUntrackLoss | null>(null);
  // A merge a connect started, shown over the panel: the repository holds this
  // same workspace with no commit in common, so the copies merge two ways.
  const [merge, setMerge] = useState<WorkspaceGitStatus | null>(null);
  const prefill = creation.step === "unconnected" ? creation.remote : null;

  /**
   * Run one call; its status replaces the shown one, its failure is shown —
   * as `describe` words it, when given. Resolves to that status, or null when
   * it threw.
   */
  const run = async (
    action: () => Promise<WorkspaceGitStatus>,
    describe: (error: unknown) => string = errorText,
  ): Promise<WorkspaceGitStatus | null> => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await action();
      apply(next);
      return next;
    } catch (err) {
      setMessage({ tone: "error", text: describe(err) });
      return null;
    } finally {
      setBusy(false);
    }
  };

  /**
   * Connect, and show the merge picker when it comes back `merging`: the
   * repository holds this same workspace but shares no commit with this
   * device, so the two copies merge two ways.
   */
  const connectTo = async (
    url: string,
    account: GitAccountRef | null,
    branch?: string,
  ): Promise<void> => {
    const next = await run(() =>
      git.connectRemote(workspaceId, url, account, branch),
    );
    if (next?.state === "merging") setMerge(next);
  };

  /**
   * Connect to a repository just created. A failure leaves it where it is —
   * APIWeave never deletes a repository — and fills the connect form in with
   * it, so Connect to remote is the retry.
   */
  const connectCreated = async (
    created: GitCreatedRepository,
    account: GitAccount,
  ): Promise<void> => {
    const remote = remoteForRepository(account, created.repository);
    setCreation({ step: "unconnected", remote });
    const connected = await run(
      () => git.connectRemote(workspaceId, remote.url, remote.account),
      (err) =>
        connectFailedMessage(account, created.repository, errorText(err)),
    );
    if (connected === null) return;
    setCreation({ step: "idle" });
    if (connected.state === "merging") setMerge(connected);
    if (created.problem !== null)
      setMessage({ tone: "notice", text: created.problem });
  };

  /** What would be lost is read first, so the dialog can say it. */
  const askUntrack = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      setUntrackLoss(await git.untrackLoss(workspaceId));
      setConfirming("untrack");
    } catch (err) {
      setMessage({ tone: "error", text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const shownError = message?.tone === "error" ? message.text : loadError;

  return (
    <>
      <div className="space-y-4">
        {shownError !== null && <Notice tone="error">{shownError}</Notice>}
        {message?.tone === "notice" && (
          <Notice tone="warning" live>
            {message.text}
          </Notice>
        )}
        <PanelBody
          available={available}
          status={status}
          shownError={shownError}
          busy={busy}
          workspaceId={workspaceId}
          prefill={prefill}
          accounts={accounts}
          apply={apply}
          run={run}
          connectTo={connectTo}
          onCreateRepository={(account) =>
            setCreation({ step: "dialog", account })
          }
          onDisconnect={() => setConfirming("disconnect")}
          onSwitchBranch={useWorkspaceSwitcherStore.getState().openMenu}
          onUntrack={() => void askUntrack()}
        />
      </div>
      <VersionHistoryDialogs
        workspaceSlug={workspaceSlug}
        handedOn={handedOn}
        accounts={accounts}
        creation={creation}
        onCloseCreation={() => setCreation({ step: "idle" })}
        onCreated={(created, account) => void connectCreated(created, account)}
        merge={merge}
        onCloseMerge={() => setMerge(null)}
        onSwitched={apply}
      />
      <ConfirmDialog
        open={confirming === "disconnect"}
        onClose={() => setConfirming(null)}
        onConfirm={() => {
          setConfirming(null);
          void run(() => git.disconnectRemote(workspaceId));
        }}
        title="Disconnect from this remote?"
        message="Every local commit stays; only the connection is removed."
        confirmLabel="Disconnect"
        intent="warning"
      />
      <ConfirmDialog
        open={confirming === "untrack"}
        onClose={() => setConfirming(null)}
        onConfirm={() => {
          setConfirming(null);
          void run(() => git.untrack(workspaceId, untrackLoss?.confirm));
        }}
        title="Stop tracking this workspace?"
        message={untrackWarning(untrackLoss)}
        confirmLabel={
          untrackLoss === null ? "Stop tracking" : "Delete and stop tracking"
        }
      />
    </>
  );
}
