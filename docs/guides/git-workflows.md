# Keep Tests in a Git Repository

*How a workspace is written as a git repository: the layout of its files, why they diff and merge well, what never reaches them, and how to run one in CI. For teams that want their API tests next to the code they test.*

> **In this release.** APIWeave tracks a workspace in a local git repository and commits to it: **Settings → Workspace → Version history (git)** has **Track this workspace**, a **Commit automatically** switch, **Sync now**, **Connect to remote** and **Stop tracking…**. That repository lives on your machine, in the app's data folder. Connect a remote and the workspace keeps itself in step with it: after each commit the app fetches the remote's branch, fast-forwards and imports it when the remote moved alone, merges the two field by field when both moved, and pushes your commits. The remote branch it tracks is chosen when you connect, and the workspace button at the top of the sidebar [creates branches and switches between them](#choose-and-switch-branches), keeping what only this branch has for when you switch back, and you can [review and merge a branch](#review-and-merge-a-branch) into the main one. A second computer can [open the same workspace](#open-a-workspace-from-git) against the same remote, on the branch you choose, and sync with it. The sidebar footer shows [where the workspace stands](#the-sync-status-in-the-sidebar) — synced, pending, syncing, incoming, merge needed, diverged, read-only or an error — in words and an icon, never colour alone. Sign in to a [GitHub or GitLab account](#git-accounts) from the sidebar footer and a workspace can sync as that account, while APIWeave [creates the repository](#create-the-repository-from-apiweave) for you. When both sides changed, non-overlapping edits survive as a real merge commit; a field both sides changed differently waits for a decision, and nothing is overwritten. When the host refuses your push, the workspace becomes read-only and keeps committing locally. `apiweave run` runs a repository's files in CI, so a checkout of the connected repository is all a pipeline needs.

## Prerequisites

- Git installed on the machine. APIWeave runs your own `git`, so its credential helpers and your configured author apply.
- Optional: the GitHub CLI (`gh`) or the GitLab CLI (`glab`), for [signing in to an account](#git-accounts) and creating the repository from APIWeave. Without either, connect a remote by its URL with your own git credentials.
- Secrets referenced as `{{secrets.NAME}}`, not typed into requests. A repository never holds secret values; see [Secrets](#secrets).

## How it works

APIWeave keeps everything in its local database, and the database stays the source of truth. A tracked workspace is also written as a tree of JSON files, a projection of the database that is the same on every machine, and each change to the workspace becomes a commit of that tree. In **auto** mode (the default) a commit is made about 30 seconds after your last edit; in **manual** mode only **Sync now** commits (a workspace with no remote calls it **Commit now**), after showing what it is about to commit. Nothing is committed when the tree has not changed.

A repository is also a format other tools can read: `apiweave run` takes a folder with this layout directly, with no database at all. See [Run a repository in CI](#run-a-repository-in-ci).

## Repository layout

```text
.apiweave/format.json              {"format": "apiweave-workspace", "version": 3}
.gitattributes                     * text=auto eol=lf
workspace.json                     workspace id, name, description, and the order of the sidebar's projects (projectOrder) and workflows outside a project (workflowOrder) once someone has changed it
projects/<slug>--<id>.json         name, description, color, workflow order (workflowId, enabled, continueOnFail)
workflows/<slug>--<id>.json        one file per workflow, including workflows in no project
environments/<slug>--<id>.json     workspace-scoped environments: name, description, swaggerDocUrl, baseEnvironmentId, isDefault, variables
presets/<slug>--<id>.json          node presets: name, nodeType, sanitized config
```

- A folder holding `.apiweave/format.json` is a workspace repository; `apiweave run` detects one that way.
- **Version 2 adds the base environment and node presets.** Version 1 is still read, with every environment extending none and no presets. **Version 3 adds each workflow's `canvasLayout`** (how auto-layout arranged it); versions 1 and 2 are still read, with none. A repository written by a newer APIWeave is refused with a message to update the app.
- **The folders are flat.** Moving a workflow between projects edits two JSON fields (the workflow's `projectId` and the projects' `workflowOrder`) and moves no file.
- A file is named `<slug>--<id>.json`. The slug is the name in lowercase (`Orders / list` → `orders-list`) and is only cosmetic: the id inside the file is the identity, and the name must end in it. Renaming a workflow renames its file; git's rename detection and the id keep that a clean change.
- Only the files above belong to APIWeave. A `README.md`, CI configuration or any other file you keep in the repository is left alone.

## Format version 3 and older APIWeave versions

APIWeave 1.7.0 and later write format version 3. APIWeave 1.6 and earlier, the app and its CLI in CI alike, cannot open a repository once it is committed with version 3. They say it was written by a newer APIWeave.

If you share a repository, update everyone before anyone starts 1.7.0:

1. **Teammates** install APIWeave 1.7.0 or later. A workspace with **Commit automatically** on commits when the app starts, so a connected one pushes version 3 as soon as the first person updates.
2. **CI** uses the CLI from 1.7.0 or later. A job that downloads `releases/latest` picks it up by itself; change the version in a job that [pins a release](ci.md#install-the-cli).
3. **Expect one large diff.** The first commit after upgrading a format 1 or 2 repository adds a `canvasLayout` line to every workflow file, so all of them show as changed.

Each branch moves to version 3 when APIWeave first commits on it. [Review and merge](#review-and-merge-a-branch) says so before a merge moves the main branch to the newer format.

## Determinism

Every file is written the same way on every machine, so a change reviews as a small diff and two people's edits rarely touch the same lines:

- **Sorted keys** inside every object; the top-level fields keep a fixed order.
- **Sorted lists**: nodes by id, with a group frame before the nodes inside it; edges by id; each folder's files by id.
- **Positions rounded** to whole pixels, because the canvas needs them but not their fractions.
- **2-space indent, LF line endings and a trailing newline**; `.gitattributes` keeps git from converting them.
- **Nothing volatile**: no revision numbers, timestamps, run results or local paths.
- **Only changed files are written**, and a file with no record behind it is removed, so an unchanged workspace changes nothing.

The id is part of every file name, so two people creating "Get user" at the same time never collide on a path.

## Secrets

Secret values never reach a repository:

- `{{secrets.NAME}}` references stay as written, so the repository says which secrets a workflow uses and CI supplies each as `APIWEAVE_SECRET_<NAME>`.
- A credential that APIWeave recognises in a request or a variable is withheld, the way an `.aweproject` export withholds it: it becomes `<SECRET>`, or a secret-named header is left out. A password in a plain-text or XML body, or in an environment's Swagger doc URL, is not recognised and is committed as typed; use `{{secrets.NAME}}`.
- A count of tokens is not a credential: a number such as `"max_tokens": 1024` in a JSON body, or the digits of one in a header, query or form field, is written as it is. A file from an earlier version says `<SECRET>` there. Reading it keeps the number you have, and your next commit writes it. Update every copy that shares the repository: an earlier version that reads such a request takes the file's config, so a password typed into the same request becomes `<SECRET>` there (the workflow's history keeps the version before).
- The `#…` part of an address, such as `#/login`, is written too. A credential that APIWeave recognises in it becomes `<SECRET>`, by the names and shapes of [What a Run Keeps of a Request](../features/nodes/http.md#what-a-run-keeps-of-a-request), and a part that cannot be read safely is withheld whole. A token with no name and no known shape, as in `#/reset/8f3a…`, is written as typed, like the same token in the path.
- A file from an earlier version has no `#…` part. Reading it keeps yours where the rest of that request, preset or variable is the same, and your next commit writes it. Where the file changed the rest too, it is taken as it is; the version before is in the workflow's history. Such a file cannot be told apart from one where the `#…` part was removed on purpose, so a part that you remove comes back from a copy that still has it: remove it in each copy.
- Secret values, their ciphertext and keys, and the list of secret names stored on this machine are never written.
- Never written either: user-scoped environments, run history, agents, and workflow revisions.
- An environment's base environment is written as its id, and is validated when the repository is read: it must be another workspace-scoped environment in the same repository, and the chain may not form a cycle or run deeper than eight environments.
- Node presets are written with their config sanitized the same way a node's is: a literal credential becomes `<SECRET>`, and `{{secrets.NAME}}` references stay as references. Their local revision and timestamps are not written.

A request that sends `<SECRET>` comes from a withheld credential. Replace it with a `{{secrets.NAME}}` reference in the app; the next commit writes the reference.

## Track a workspace

1. Open **Settings → Workspace → Version history (git)**.
2. Click **Track this workspace**. The first commit holds the whole workspace.
3. Leave **Commit automatically** on, or turn it off to commit only when you choose: **Sync now** (**Commit now** while there is no remote) lists what changed and takes an optional message — see [Manual mode](#manual-mode-the-commit-dialog). Left empty, the message names the files the commit changed.

If git does not know who you are, the panel asks for a name and email once and keeps them in this workspace's repository only; your global git configuration is not touched.

The repository is an ordinary git repository at `<userData>/git/<workspace id>/`; see [Installation](../getting-started/installation.md) for where `<userData>` is. It is browsable with any git tool, and only APIWeave should write there. **Stop tracking…** deletes that repository and its commits. The workspace keeps what the open branch has on this device. Workflows, projects, environments and node presets that only other branches have are deleted too, with their runs, versions and saved secrets; the dialog says how many before you confirm.

## Connect a remote

A tracked workspace can be connected to one remote repository on a git host, so its history is kept somewhere other than your machine and other machines can sync with it.

1. In **Version history (git)**, choose the **Account** to connect as. The first signed-in account is chosen to begin with; see [Git accounts](#git-accounts).
2. Choose the **Repository** from the account's list, which holds the ones an APIWeave workspace is in, or that APIWeave created for one: the account's own, its GitHub organizations' or GitLab groups', and those it collaborates on. **Show all repositories** lists the rest, such as an empty repository you made on the host yourself. **Create repository…** makes a new empty one on the host for you; see [Create the repository from APIWeave](#create-the-repository-from-apiweave).
3. Optionally choose a **Branch** with **Choose branch…**, which lists the branches the remote has. **This workspace's branch** keeps the one its history is on. The branch is where the workspace's commits are pushed and where the remote's changes are read from; see [Choose and switch branches](#choose-and-switch-branches).
4. Click **Connect to remote**.

The list is read when the form opens, kept per account for as long as the form is open, so switching back to one already listed costs nothing; the refresh button beside **Repository** (tooltip **Refresh repositories**) reads it again. Connecting a repository with commits follows the same rules below — joined when it shares this workspace's history, a two-way merge when it holds this workspace without a shared commit, and refused when it holds another workspace. The list holds the account's 500 most recently active repositories, none archived; when some could not be read (an organization that requires single sign-on, say) or the list stops at 500, a line under it says so.

**Use a URL instead** takes a URL for a repository the list does not hold. An `https://` URL on the host of an account that signs in over HTTPS is reached as that account; any other URL with your own git sign-in. **Your own git sign-in (credential manager or SSH key) — another host**, the last option under **Account**, is for any other host (Bitbucket, Gitea, a server of your own). With no account signed in, the form is the URL field alone: create an empty repository there (no README, no first commit) and paste its URL.

An account that `gh` or `glab` set up for SSH connects by the repository's SSH URL, with your SSH key, and is not bound to the workspace: an account signs in over HTTPS only. A connected SSH remote shows no **Account** picker for the same reason.

### Create the repository from APIWeave

With a GitHub or GitLab account signed in, **Create repository…** under the **Repository** list does both steps:

1. Choose the **Account** to create it as, and the **Owner**: the account itself, or one of its GitHub organizations or the GitLab groups where it is at least a Developer.
2. The **Repository name** starts as the workspace's slug. It may hold letters and digits, with single `.`, `_` or `-` between them; it cannot end in `.git` or `.atom`.
3. **Visibility** is **Private** unless you choose **Public**.
4. **Create and connect** creates an empty repository — no README, licence or first commit — tags it with the topic `apiweave-workspace`, and connects the workspace to it. An HTTPS account is bound to the connection, so every sync uses its token; an SSH account connects by the SSH URL, with your SSH key.

**From Create workspace.** A new workspace can start out synced: in **Create workspace**, **Sync with GitHub or GitLab** is on once one of your GitHub or GitLab accounts is signed in (with none, it starts off and offers to sign in when you turn it on); fill in the same fields; the repository name follows the workspace's slug until you change it. **Create workspace** then creates the workspace, tracks it, creates the repository and connects to it. If a step after the first fails, the workspace stays created — and tracked, once tracking has succeeded — the dialog says what happened, and **Open Version history** takes you to where to finish: create the repository there, or connect to the one that was created. When git does not know who you are on this computer, the dialog asks for **Your name** and **Your email address** rather than stopping, and **Save and commit** carries on to create the repository and connect.

**After an agent creates a workspace.** A workspace created over MCP is offered the same wherever you are in the app: a **Create a repository?** dialog names the workspace and asks whether to track it in git and create a repository for it as one of your accounts. It holds the same account, owner, repository name (following the workspace's slug until you change it) and private fields as **Create workspace**, and **Create repository** does what its sync does, down to asking for **Your name** and **Your email address** and offering **Open Version history** when a step after the first fails. **Not now** leaves the workspace as it is. The agent never creates repositories or uses your git accounts, so the app asks you. Several workspaces created in a row are asked about one at a time; a workspace opened from a repository is never asked about, and one deleted before its turn is skipped.

A name that already exists is refused, naming the repository; APIWeave never adopts it. If the repository was created but connecting to it fails, the message says so, the repository is kept — APIWeave never deletes one — and the connect form is filled in with its URL, so **Connect to remote** tries again. If the topic could not be added, the panel says so; the repository works without it.

The URL takes one of four forms:

- `https://host/owner/repo.git`
- `ssh://git@host/owner/repo.git`
- `git@host:owner/repo.git` (the scp-like form `user@host:path`)
- `file:///path/to/repo.git`, for a repository on a drive or share

Plain `http://` and `git://` are refused, and so is a bare path such as `C:\repo` or `repo.git`, a URL with a query string or fragment, and a host or user name that starts with `-`.

What happens next depends on what the repository holds:

- **No branches at all:** the workspace's history is pushed to the branch chosen (the `main` branch unless another was picked), and the connection becomes the workspace's sync target. It must be a bare repository (as every host creates), not a working copy somebody uses: git cannot push to a working copy's checked-out branch, and the connection is refused saying so.
- **Already holding this workspace's history** (a shared commit, a copy of the app's repository, for instance): it is joined as it is, and the app syncs both ways from then on.
- **Holding this same workspace with no shared commit** (tracking was stopped and started again, or this device's history folder was recreated): the remote is connected and a **two-way merge** starts at once — the workspace becomes **merging**, and the merge view opens. Identical files are taken as they are, a record or file only one copy has is kept, and a place both copies hold with different values is a conflict. Nothing is pushed until every conflict is settled; see [Reconnecting a workspace whose history was restarted](#reconnecting-a-workspace-whose-history-was-restarted).
- **Holding another workspace's history:** the connection is refused with `That repository holds a different workspace (<name>). Open it from git to work on that one, or connect a repository that belongs to this workspace.` If the repository's workspace id differs from this one only in letter case, the message says so and says to rename the workspace in the repository's `workspace.json`, because both would use one folder on Windows and macOS.
- **Holding history this workspace did not come from:** the connection is refused with `That repository already has history this workspace did not come from.` That covers a branch with no readable `workspace.json` and another project's history. Choose the branch that holds the workspace with **Choose branch…**, or [open it from git](#open-a-workspace-from-git). A repository written by a newer APIWeave says so and asks you to update the app.
- **Holding branches, but not the one to track** (a repository whose only branch is `master`, say): the connection is refused with `That repository has branches, but none called <branch>.` Choose the one that holds this workspace with **Choose branch…**; only a repository with no branches at all counts as empty.
- **Unreachable, or refusing you:** the connection is refused with git's own message, and the workspace stays unconnected.

A refused connection leaves the workspace unconnected and its history untouched. The workspace's own repository is left with no remote, whatever it had. Git runs with its prompts off and uses your own configuration, so the host's credentials must already be available to it (an SSH key, or a credential helper that has signed in). Credentials never go in the URL: the URL is stored in plain text, in the app's database, in the repository's configuration and in the panel, so one that carries a user name or password (`https://user:token@host/…`) is refused. Use an SSH URL, or sign in through git's credential helper. The `git@` of an SSH URL is an account name, not a credential, and is accepted.

A workspace has one remote. **Disconnect** removes it after you confirm: every local commit stays, and nothing on the host is touched. To point a workspace at another repository, disconnect it and connect again.

Two things to know about the history that is pushed:

- The push creates the tracked branch (`main` unless another was chosen), but a new empty bare repository's own `HEAD` may name `master`. Someone cloning it then gets no checkout and must ask for the branch: `git clone --branch main <url>`.
- **Stop tracking…** deletes the app's repository, and tracking again starts a new history. A remote that holds the old one has nothing in common with the new one; connecting it starts a two-way merge rather than being refused. Connect a fresh empty repository instead if you want to start without the old copy.

## Reconnecting a workspace whose history was restarted

**Stop tracking…** deletes this device's repository and its commits; **Track this workspace** starts a new history from the workspace's current content. The old repository still holds the same workspace (the same `workspaceId` in `workspace.json`) with a different first commit, so connecting it again has no ancestor to merge from.

That is not a refusal. Choosing the old repository in the list, or giving its URL, and **Connect to remote** binds it and starts a **two-way merge**: the workspace becomes **merging** and the merge view opens as soon as the connect returns. **Review merge** in the sync status popover opens it again after closing.

In a two-way merge:

- A file both copies hold identically is taken as it is.
- A record or file only one copy has is kept, so nothing added on either machine is lost.
- A record both copies hold is merged field by field, nodes and edges inside a workflow included. A place both copies hold with different values is a conflict: with no base to say which side moved, neither value is preferred, so it is listed even where only one side would have changed it.
- Nothing is pushed until every conflict is settled. **Finish merge** commits the merge with both roots as parents and pushes it, so the remote holds both histories from then on.

**Abandon merge** leaves the workspace **Diverged** with the remote still connected: every local commit stays on this device, nothing is pushed, and **Sync now** merges the two again. **Discard local changes** loads the remote's copy instead, and **Disconnect** keeps this device's history and drops the remote.

The refusals that remain:

- A repository holding **another workspace** is refused by name: `That repository holds a different workspace (<name>). …`; open it from git to work on that one. If the ids differ only in letter case, the message says to rename the workspace in the repository's `workspace.json`, because both would share one folder on Windows and macOS.
- A repository whose `.apiweave/format.json` names a format this build does not read says `This was saved by a newer version. Update APIWeave.`; update the app.
- A repository with commits but no readable `workspace.json` on the branch being synced is refused as history this workspace did not come from. Choose the branch that holds the workspace, or open it from git.

A sync can reach the same two-way merge without a connect: if this device's history folder was deleted and recreated, or the remote's branch was replaced by another copy of this workspace, the next cycle finds no common commit and stops for you the same way. A branch holding a *different* workspace is the refusal above instead, with the sync-time wording.

## Choose and switch branches

A workspace tracks one branch of its remote. The branch is chosen when the workspace is connected (step 3 under [Connect a remote](#connect-a-remote)) and when a repository is [opened from git](#open-a-workspace-from-git). On connect, **This workspace's branch** keeps the one its history is already on; on open, it opens the repository's default branch. The chosen branch is what every cycle fetches, merges and pushes.

The workspace button at the top of the sidebar names the open branch under the workspace's name. It turns violet when that branch is not the workspace's main one. Click it, or press **Ctrl+Shift+B** (**⌘⇧B** on macOS), for a menu with your workspaces on the left and the branches of one of them on the right:

- **Change workspace:** click it. It opens on the branch it was on.
- **Change branch:** click the branch. It opens in place of the current one.
- **Change both at once:** point at another workspace, or press the right arrow on it, to list its branches, then click one.
- **Create a branch:** click **New branch**, or type a name that does not exist yet. A name that differs from an existing one only in capitals is refused, because Windows and macOS can take the two for the same branch. A branch started from the open one takes the edits you have not committed yet with it. One started from another branch leaves them where they are. The branch reaches the remote with its first push.

![The workspace menu open on two branches, with fix/cart-total current and buttons to review and merge it, update it from main or open a pull request](https://apiweave.app/media/screens/git-branch-switcher.webp)

**Switch branch…** under **Version history (git) → Remote** opens the same menu. What to know about switching:

- The menu shows the branches this device knows at once and asks the remote for new ones in the background, so a branch created on another machine appears without reconnecting. Offline, any branch already on this device still opens.
- Your edits are committed on the branch being left first, and commits not pushed yet stay on it. They are pushed the next time that branch is open and syncs.
- Unsaved canvas edits are saved or asked about. An open editor or form with changes that are not applied or saved can only be given up: APIWeave asks **Discard** or **Cancel** first.
- A workflow, project, environment or preset the other branch does not have is set aside, not deleted. It is hidden until you open a branch that has it, and comes back with its run history, earlier versions and secrets. Deleting a record on a branch other than the main one sets it aside in the same way, because main may still have it. Records that no branch has any more, here or on the remote, are deleted for good after a later switch or pull. Records that only the remote had when you disconnected it, or that were set aside when the history folder had to be recreated, stay hidden until a branch that has them is seen again, or until you stop tracking or delete the workspace.
- Switching and creating a branch are refused, and everything stays as it was, while a run or a browser recording is in progress or while an agent is in the middle of a change. A switch is also refused while a merge is waiting, when the target holds another workspace, or when no branch has that name.
- Home, run lists and averages show the runs made on the open branch. Runs from before APIWeave recorded the branch show on every one.
- Secret values are shared by every branch on this device. Environment variables belong to the branch, like the rest of the environment.
- A checkout that cannot be imported puts the clone back on the branch and commit it was on, so the next sync cannot push one branch's tree onto another.

The workspace's local git history is never rewritten by a switch: a commit that was not pushed stays on the branch it belongs to. `apiweave run` reads whichever branch was checked out, so a CI checkout needs `--branch` for any branch other than the repository's default.

## Review and merge a branch

The **main branch** is the one the others start from and merge into. On any other branch, the switcher's menu starts with that branch and offers **Review and merge**, **Update from main** and, with a remote, **Open pull request**. (The buttons name your main branch.) Unsaved edits are saved or asked about first, as when you switch.

**Review and merge** opens a page that lists what the branch changes: projects, workflows, environments and presets, and under **Other files** anything else the merge brings, such as a README or a CI script. Each workflow shows its last run on this branch and says when it was edited since. Click a workflow to open it, or a run to read it. Beside the list it says:

- how many workflows passed their last run;
- whether the main branch has changes this one lacks;
- secrets the changes use that have no value on this computer, or a value only here, which your teammates have to add themselves;
- when merging moves the main branch to a newer repository format, which older APIWeave versions, also in CI, can no longer open.

None of these stops a merge, except that a branch behind the main one has to be updated first.

- **Update from main** brings the main branch's changes into yours. If both changed the same field, the [merge view](#resolving-a-merge) opens with the two sides named after their branches. You settle them on your branch; the main branch is not touched. **Cancel update** puts your branch back as it was.
- **Merge into main** puts the branch's work on the main branch, pushes it, and opens it. What is merged is what the page shows: if the branch or the main one moves while you read, the button waits until you have looked again. **Delete the branch after merging** removes it here and on the remote.
- **Open pull request** pushes the branch and opens your host's new pull request page in the browser, for GitHub, GitLab and hosts you are signed in to with `gh` or `glab`. It is also the way through when the host refuses a push to the main branch: nothing is merged then.

A branch whose work already reached the main one, through a pull request for instance, says so and offers to delete it. That opens the main branch, and the branch's runs are kept.

**Delete a branch** with the bin button on its highlighted row in the menu: arrow to it, then press **Tab** until the button is focused (on a branch, that branch's own buttons come first). The main branch cannot be deleted, and nor can the open one unless its work is already merged, in which case the main branch is opened first. A branch holding work that is not on the main branch is asked about a second time: deleting it loses that work and the runs made on that branch.

## Test a feature with an agent

Your code is on a branch, say `feat/checkout-v2`, and an agent is [connected over MCP](../features/mcp-integration.md#branches) to a tracked workspace.

1. Tell the agent *"test this in APIWeave on the same branch"*. It opens a branch of that name in the workspace, creating it if needed. A new branch starts from the one that is open unless the agent names another, so ask for one from the main branch if it should not include another branch's work. The new workflows, edits and runs land there; the main branch does not change.
2. APIWeave shows a notice, **Claude Code started a branch** (or **switched branch**), with **Switch back**. It stays until you dismiss it or the workspace changes branch again. If the agent created the branch, the edits you had not committed yet are committed to the branch it left, and are on the new one too. (When you create a branch yourself, they come along with it instead.)
3. Keep working in your terminal. If you try to leave the branch while the agent has changed or run something there in the last 10 minutes, APIWeave asks first: **Stay on this branch**, or switch. If you switch, the agent's next change is refused instead of landing on the branch you moved to, and it may switch back.
4. When your code is merged, ask the agent to merge the tests, or [review them first](#review-and-merge-a-branch) on the review page and merge there.

An agent merges when you ask it to. It can open, create and merge branches, settle conflicts and delete merged ones. It cannot delete an unmerged branch, discard changes, connect a repository, choose an account or get past a protected main branch; there it gives you the pull request address, where APIWeave has one for the host.

## Follow your code

Link the folder of the code you are testing, and APIWeave says when the two are on different branches. In **Settings › Version history (git) › Code folder**, click **Choose folder…**. APIWeave only reads which branch that folder is on: it writes nothing there and runs no git command in it. The link is per workspace and stays on this computer.

[Agents](../features/coding-agents.md) use the folder too: one launched from a workflow or project that has no folder of its own starts in it, and can change files there like any agent in its working folder.

- **An offer to follow.** When the code is on another branch than the open workspace, a notice says so, with **Switch to <branch>**, or **New branch…** when the workspace has no branch of that name. A name that differs only in capitals counts as the same branch. APIWeave never switches by itself. It offers each code branch once: dismiss it, or switch elsewhere, and nothing more is said until the code moves again or you link another folder.
- **Main goes with main.** When the code is on its main branch (what `origin` names, else `main` or `master`), the matching branch is the workspace's main one, whatever either is called. If the workspace is still on a branch whose work is not on its main branch yet, the notice says your code is back on its main branch and offers **Review and merge**, which opens the [review page](#review-and-merge-a-branch) of that branch. Once the branch is merged, it offers **Switch to <main branch>** instead.
- **In the menu.** The matching branch says **matches your code**, and **New branch** starts with the code's branch name.
- **When the code is merged.** With a branch other than the main one open, the menu and the review page ask GitHub or GitLab for the code repository's newest pull request of the branch with the same name, and say whether it is merged or still open. It informs only; nothing is blocked.

To run the matching tests for a pull request in the code repository, see [Test a code pull request](ci.md#test-a-code-pull-request-with-the-matching-tests-branch).

## Git accounts

APIWeave signs in to GitHub and GitLab with their own command-line tools, [`gh`](https://cli.github.com) and [`glab`](https://gitlab.com/gitlab-org/cli), which keep the tokens in your system keychain; APIWeave stores none. A workspace connected over `https://` can sync as one of their accounts instead of whatever your credential helper answers with, which is how two accounts on one host each push to their own repositories.

- **The accounts menu** is the square button at the right end of the sidebar footer's top row, after the Tutorials button, the theme menu and the version button (in the collapsed rail, the icon under the sync control). It shows the account the current workspace syncs as: a GitHub account's profile picture, or the account's initials for GitLab and whenever the picture cannot load (a plain person icon when the workspace has no account). Open it to see every account by host, which one this workspace uses, **Add GitHub account** and **Add GitLab account**, and a link to the settings page. For a workspace that is not tracked yet, or has no remote, it also offers **Set up sync for this workspace…**, which opens its Version history. The accounts are read from `gh` and `glab` each time the menu opens.
- **Settings → App → Git accounts** says whether each tool is installed and which version, or where to get it when it is not, and any problem a tool reported (an expired sign-in, a tool that did not answer). It lists each account with the workspaces that sync as it, and **Sign in…** opens the same dialog as the menu. **Refresh** asks the tools again, after a sign-in made in a terminal for instance. After installing a tool, restart APIWeave: a running app does not see a program added to `PATH` since it started.
- **Signing in.** Choose **Add GitHub account**, **Add GitLab account** or **Sign in…**. Keep the **Host** at `github.com` or `gitlab.com`, or name another instance, then click **Sign in in the browser**. APIWeave runs the tool's own browser sign-in: the dialog shows the one-time code (with a copy button) and opens the page to enter it on, and waits while you finish there. **Open browser again** reopens the page, and **Cancel** stops the tool, as does closing the dialog. When it is done the dialog says *Signed in to `<host>` as `<login>`*. A GitHub Enterprise Server without a device flow shows no code: the page alone finishes the sign-in. A finished sign-in also [offers to open the account's workspaces](#workspaces-a-sign-in-finds).
- **What signing in changes outside APIWeave.** On GitHub, the account becomes `gh`'s active account on that host, exactly as `gh auth login` does in a terminal: `gh` commands there, and repositories that use `gh`'s credential helper, act as that account. On GitLab, the sign-in replaces the account `glab` had for that host, sets that host's protocol to HTTPS, and may make it `glab`'s default host. Neither tool changes your git configuration.
- **GitLab requirements.** The sign-in uses GitLab's device flow, so the host must be GitLab 17.9 or later, and `glab` must be a version whose `auth status --output json` APIWeave can read the accounts from. A host or tool that cannot do it fails with the tool's own message; connecting a remote by its URL still works as before.
- **Which account a workspace uses.** For a connected `https://` remote, **Version history (git)** offers **Account** under **Remote**: the accounts on the remote's host, plus **Your own git sign-in (credential manager or SSH key)**. A bound account that is no longer signed in stays listed, marked as not signed in, so the choice never changes silently. APIWeave asks `gh` or `glab` for that account's token on every fetch, push and clone, and stores none. Choosing another account applies to the next sync; it is this machine's setting and is never written to the repository, exported or shown to an agent. An SSH remote shows no account picker, because SSH is answered by your SSH key.
- **Several accounts on one host.** `gh` keeps several accounts per host, so each GitHub account is a separate sign-in and a workspace can choose between them. `glab` stores one token per host, so signing in to a GitLab host it already has replaces that account: a second GitLab account needs a second host (`gitlab.com` and a self-hosted instance, say). The settings page says so; the menu says so once a GitLab account is signed in.
- **When a sync refuses the account.** A bound account only works when the remote resolves to exactly one `https://` URL on the account's own host and port. A `url.<base>.insteadOf` or `pushInsteadOf` rule that rewrites the remote to SSH, or an extra `[remote "origin"]` `url` or `pushurl` in your git configuration that a push would also go to, makes the sync stop with *APIWeave couldn't get this workspace's account's sign-in…* before anything is sent. Remove the rule or the extra `url`/`pushurl`, or choose **Your own git sign-in** for that workspace. Without an account, nothing changes: your own helpers and SSH keys answer exactly as they did before accounts existed.
- **Without a tool.** With neither `gh` nor `glab`, nothing changes: connect a remote by its URL, signed in with your own git credentials. With one missing, its sign-in is disabled; the menu points to the settings page, which says where to install it.

The one-time code is a sample (`DEMO-CODE`); no account is signed in.

![The Add GitHub account dialog showing a sample one-time device code](https://apiweave.app/media/docs/git-sign-in-code.webp)

### Workspaces a sign-in finds

When a sign-in finishes, the dialog lists the account's repositories that hold a workspace not on this computer yet, each with a ticked checkbox. Untick any you do not want here, then choose **Open N workspaces**: they are cloned and opened one at a time as that account, and each appears in the switcher as it opens, with no switch away from what you are doing. **Not now** closes the dialog and clones nothing. This is how a new computer gets the workspaces kept in those repositories.

Nothing is cloned until you ask, so a workspace you removed from this computer is offered again on the next sign-in and stays here only if you tick it. A repository already connected to a workspace on this machine is not offered, and neither is an empty one: it holds no workspace to open — one APIWeave created but never pushed to is finished by connecting to it from the workspace that made it. The dialog shows how each open ended: the workspace's name, or why the repository could not be opened (for instance one whose workspace files are not valid); the rest are opened regardless. Lines the host reported while listing — an organization it could not read, a list cut at its cap — are shown below the list.

## Sync with the remote

A connected workspace syncs by itself. In **auto** mode, about 30 seconds after your last edit the app commits the workspace and then runs a full cycle:

1. **Fetch** the remote's branch.
2. **Integrate**: when only the remote moved, fast-forward the clone to it and import its records into the database, so the two computers see the same projects, workflows and environments. When both sides moved, merge them by record, node and field; a merge without conflicts becomes a real two-parent commit, which is imported and then pushed like any other change. The workspace list, the sidebar, an open project page and the environments page refresh as the import lands, as they do for an agent's write. If the app is closed or stops between moving the clone and finishing the import, the next start puts the clone back where the database is and the import runs again, so the remote's change is never committed away.
3. **Push** this device's commits. If the remote moved in the meantime, the app fetches once more, brings it in, and pushes again; a rejection that only means the remote is ahead is retried this way. If the remote moves yet again during that retry, the sync stops with an error and pushes nothing; the next sync (the next automatic one, or **Retry**) fetches and merges again.

The app also runs a cycle when it launches and every 5 minutes while it is open. In **manual** mode an edit schedules no commit; the launches and the interval only fetch, so the workspace knows how many remote changes are waiting, and **Sync now** commits and syncs when you choose. When that sync stops short (a merge that needs a decision, an abandoned merge, a refused push or an unreachable remote), the commit still happened locally, and the sync status and the panel show why the sync stopped.

**Merging.** If both this device and the remote gained commits since they last agreed, the app merges them by record, node and field. Edits that touch different things are combined, positions take the remote's, and an edge whose node the other side deleted is dropped — the merge view's **N changes merged automatically** list names what it settled that way before you finish, and **Finish merge** writes those notes into the commit message. The result is a real merge commit with both sides' history as parents, so nothing either side committed is lost, and the next push carries it. Where the same field changed differently on each side, the workspace stops at **merging** (`Merge needed` in the sync status): nothing is pushed and nothing is imported, and **Review merge** opens [the merge view](#resolving-a-merge), where each conflicted record and file is settled by a copy or by a value you type. A reconnect with no shared commit stops the same way, with every place both copies hold differently listed (see [Reconnecting a workspace whose history was restarted](#reconnecting-a-workspace-whose-history-was-restarted)). Every change that did not conflict is already part of the merge, and both sides stay on this device and the remote until it is settled. While it waits, auto-commit pauses: edits you make are saved but not committed; finishing commits them first and redoes the merge on top of them, so they are neither overwritten nor lost. Settling the last conflict commits the merge, imports it and pushes in one step. **Abandon merge** in the view gives up the merge without giving up a commit: the workspace becomes **diverged**, and **Sync now** offers the merge again. While it is diverged, auto mode still commits your edits on this device, the ones made while the merge waited first; it only stops merging and pushing until you choose **Sync now**. A crash or a quit while a merge waits changes nothing — the commits are stored, the conflicts are recomputed from them at the next start, and the choices saved by closing the view are kept. The exception is a history folder that was deleted: the next start recreates it from the workspace as a new history the remote does not share, so the waiting merge is dropped and the next sync merges the two ways and stops for you again (see [Reconnecting a workspace whose history was restarted](#reconnecting-a-workspace-whose-history-was-restarted)). Disconnecting the remote drops a waiting merge too; your commits and edits stay.

**Read-only.** A host can refuse a push, because you have no write access or because the branch is protected. The app then marks the workspace read-only: your edits save and commit locally as usual, the remote's commits still come in, and the automatic cycles push nothing, but **Retry** still attempts the push, in either mode. Only a push that sends commits and succeeds clears read-only, because that is what proves the host accepts you again; a sync with nothing to send pushes nothing and leaves it set. The remote's commits come in only while this device has none of its own: once you edit a read-only workspace, those local commits never leave it. A later remote change is still merged in and imported, with the merge committed locally, but the push that follows is refused again, so the workspace stays read-only with unpushed commits until a push succeeds. The refusal's message stays in the panel through later commits and pulls. Another failure, such as a fetch that fails, replaces it with its own message, and once that failure is over the panel shows no message; the workspace stays read-only either way.

## The sync status in the sidebar

A tracked workspace shows its state at the bottom of the sidebar, as an icon and a word, so it never depends on colour alone. When the sidebar is collapsed to its rail the word is dropped and the icon carries a tooltip naming the state. Click it for an explanation of the state and what to do about it, when the workspace last synced, its last commit, and a link to **Version history settings**. A workspace that is not tracked shows nothing. The workspace switcher shows the same icon on each tracked workspace's row, named by its tooltip; an untracked workspace keeps its usual tile.

| State | Shown when | What the popover offers |
| --- | --- | --- |
| **Synced** | Nothing is waiting either way. | **Sync now** |
| **Uncommitted changes** / **N to push** | This device has work the remote does not: edits not yet committed, or commits not yet pushed. The label counts what is known — `2 to push` when only commits wait, **Unpushed changes** when both do. | **Sync now** |
| **Syncing** | A cycle is running. | — |
| **Incoming (N)** | Manual mode, and the remote has `N` new commits this device has not brought in. | **Sync now** brings them in |
| **Merge needed** | Both this device and the remote changed, and some fields were changed differently on each side — or the two copies share no history. Nothing is pushed or imported until each conflict is settled. | **Review merge** opens the merge view; **Discard local changes** loads the remote's version instead |
| **Diverged** | You abandoned a merge. Every local commit is kept and nothing was pushed. | **Sync now** merges again, **Discard local changes** |
| **Read-only** | The host refused your push: *You can't push to this repo — your changes stay on this device.* If a later sync also failed, that failure is told after it, with git's text as detail; the state stays Read-only. | **Retry**, **Discard local changes** |
| **Sync error** | The last cycle failed; the message says why and what to do (below). | **Retry** |

![The sidebar sync status reading Merge needed after both sides changed](https://apiweave.app/media/screens/git-sync-status.webp)

**Retry** is **Sync now** under another name: in manual mode with edits waiting it opens the same commit dialog first.

A workspace with no remote says **Local history** (or **Local history · uncommitted** while edits are waiting), **Committing** or **Commit error**, and offers **Commit now** only when there is something to commit: there is nothing to push.

**The pending label is a flag with a count only where the count is known.** Whether the database holds edits the last commit does not is known cheaply and stays right across restarts, so **Uncommitted changes** always shows. How many records changed means serializing the whole workspace and comparing it with the last commit, which is too much to repeat on every status, so it is not shown in the sync status: **N to push** counts commits waiting for the remote, **Unpushed changes** says both kinds of work are waiting, and the exact list of changed workflows, projects and environments is what [the commit dialog](#manual-mode-the-commit-dialog) shows.

**Discard local changes** always asks first: it throws away every local commit and every change not yet committed, and loads the remote's version of the workspace in its place — a record you added here and never committed is gone too. It cannot be undone. It is offered from the sync status popover for a merging, diverged or read-only workspace, and always from the settings panel while a remote is connected.

### Manual mode: the commit dialog

In manual mode, **Sync now** with edits waiting opens a dialog before anything is committed. It lists what the commit would hold by the records' names, not file paths — *Added workflow "Checkout"*, *Changed environment "Prod"*, *Deleted project "Billing"* — and has a **Commit message** field. Leave the message empty and the commit names the files it changed. **Commit and sync** (**Commit** with no remote) then commits, fetches, brings in what the remote has and pushes. A deleted record is named from the last commit, because the record itself is gone. The list is worked out in memory against the last commit and writes nothing into the repository, so looking at it, or cancelling it, changes nothing. Renaming a record is one *Changed* line, not a deletion and an addition. With nothing waiting, **Sync now** just syncs. In auto mode **Sync now** syncs straight away.

### Resolving a merge

**Review merge** opens the merge view over whatever you were doing — from the sync status popover, from **Version history settings**, or on its own when a connect or a sync starts a two-way merge. Closing it leaves the merge waiting; every valid choice is saved, so reopening starts from them. A value that is not valid JSON settles nothing and is not saved, and closing with one asks first.

This is a simulated two-way merge with one conflicting field, not a real remote.

![The merge view resolving a conflicting field with Yours, Result and Remote columns](https://apiweave.app/media/docs/git-merge-resolve.webp)

The left list groups the conflicts under **Workspace**, **Projects**, **Workflows**, **Environments**, **Node presets** and **Files**. Each entry shows the record's name, its number of conflicts and either **Resolved** or **N left**; the open one is highlighted, Tab reaches each, and the arrow keys move between them. The pane beside it names the item's kind and name, the author, short commit and date of the commit each copy last made to it (*Commit details unavailable* when those cannot be read), and offers **Accept yours** / **Accept remote** for the whole item.

Each conflicted place is a row headed by the field's name, or **Whole record** / **Whole file** at the record's root, with **Yours**, **Result** and **Remote** side by side. The result is what the merge would write — the remote copy's value until you decide — and reads **Unresolved** until something settles it. On the widest layout, **»** beside **Yours** and **«** beside **Remote** carry that copy into the result; when the columns stack on a narrower window, the same choice is **Use yours** and **Use remote** under each copy. A copy that side deleted or never had says *Not present*. A whole-record or whole-file conflict, or a record whose two copies cannot make a valid record, is a choice of copies only, and says so.

**Result** is editable: a text field is edited as its text and stays text, while any other value is edited as JSON — text in quotes, numbers, `true`, `false` and `null` as they are. Empty or invalid text settles nothing and the error is said under the control. The value is checked against the record when the merge is finished, and a value holding secret storage is refused with a plain sentence. **Compare** under a long value opens a read-only diff of both copies, side by side on a wide view and inline on a narrow one; **Hide comparison** folds it again.

**Accept yours** or **Accept remote** for an item replaces any value you typed there after asking. **Accept all yours** or **Accept all remote** in the header settles every conflict in every record and file after a confirmation, and any field can still be changed afterwards. A copy choice for a whole item or for everything clears that item's field choices, so an older field pick cannot override it. **Previous conflict** and **Next conflict** move between the conflicts still undecided, wrapping at the ends; **Alt+↑** and **Alt+↓** do the same from the view.

Above the conflicts, **N changes merged automatically** folds what the merge repaired on its own — positions both copies moved, a project's workflow order, an edge or frame a deletion left dangling, and a workflow's reference to a project or environment the other copy deleted. Those notes are recomputed as you decide, because a pick can leave an edge or frame dangling, so check them before **Finish merge**; the commit message carries them.

**Finish merge** is enabled only when every listed conflict has a decision, and sends all of them together. A resolve that leaves conflicts — because the merge was redone on top of edits made while it waited, or a typed value does not make a valid record — lists what is left and keeps the decisions already made, so the next **Finish merge** sends the complete set again; a failure says why and keeps the decisions, so a retry costs nothing. When git does not know who you are, the view asks for your name and email inline and carries on with the finish. When the last conflict is settled, the merge commit is created, imported and pushed.

**Abandon merge** asks first, because it is the deliberate way out: every local commit and change stays on this device, nothing is pushed, and the workspace becomes **Diverged**. **Sync now** then merges again. A two-way merge with no shared history is abandoned the same way, with the remote still connected.

### What the error messages say

| Failure | Message |
| --- | --- |
| Git is not installed | *Git isn't installed — install Git and restart APIWeave.* |
| Git does not know who you are | *Git doesn't know who you are on this machine — enter your name and email in the workspace's version history settings.* The popover links there, and offers no Retry until you have. |
| The host did not accept your credentials | *Sign-in to github.com failed — your credential manager will ask again on retry.* |
| The host refused a fetch or a clone | *github.com refused access to this repo — check the URL, and that you're signed in with an account that can read it.* A refused *push* is not an error: it makes the workspace read-only (above). |
| The host cannot be reached | *Can't reach github.com — check your connection. APIWeave retries every 5 minutes.* |
| The host did not answer in time | *github.com took too long to answer — check your connection and retry.* |
| The remote moved at the same moment | *Someone pushed to the remote at the same moment — retry to bring their changes in first.* |
| The local history folder is gone or damaged | *This workspace's history folder on this device is missing or damaged. If it is missing, restarting APIWeave recreates it; if it is damaged, stop tracking the workspace in its version history settings and track it again.* |
| The remote address or branch name is unusable | *APIWeave can't use this remote address or branch name — check them in the workspace's version history settings.* |
| Git ignores a file APIWeave writes | *Git ignores workflows/….json, so nothing was committed.* The message names the ignore rule and the file it is in: remove the rule, then sync again. Nothing is pulled or pushed until then, and your edits stay in APIWeave. Removing the rule commits the files it kept out, so they reach the remote. **Discard local changes** instead deletes the records that were never committed, with their secrets. |
| Anything else git reported | *Git reported an error APIWeave doesn't recognise — retry, and see the details below if it persists.* |

The host in the message is the one in the remote's URL (`github.com` for `https://github.com/…` and `git@github.com:…` alike), or "the remote" when the URL names none. Git's own text for the failure is shown under the message as detail. A failure that is not git's — a repository file that does not validate — shows its own message.

### Where the settings are

**Settings → Workspace → Version history (git)** holds the same state and actions as the sync status popover, plus the **Commit automatically** switch, the **Remote** and its **Branch** with **Switch branch…**, **Connect to remote** or **Disconnect**, and **Stop tracking…**. In a tracked workspace with at least one workflow in no project, a notice above the sync controls names up to three of those workflows, says `apiweave run` leaves them out, and adds “and N more” for the rest.

![Version history (git) with a connected remote and its branch](https://apiweave.app/media/screens/git-version-history.webp)

## Open a workspace from git

A repository that holds a workspace (one a teammate pushed with [Connect a remote](#connect-a-remote), for example) can be opened here as a new workspace.

1. Open the workspace switcher at the top of the sidebar and choose **Open from git…**. When no workflow is open, Home has the same **Open from git…** button.
2. Choose the **Account** and the **Repository** from its list. Optionally choose a **Branch** with **Choose branch…**, which lists the branches the remote has; **Default branch** opens the repository's default. Click **Open workspace**. The clone, and every later sync, reach the repository as that account (an SSH account by the SSH URL, with your SSH key).

The list holds the account's repositories with a workspace in them: `.apiweave/format.json` on the default branch, which APIWeave asks the host about without cloning anything. Repositories tagged with the topic `apiweave-workspace`, which every one APIWeave creates gets, are listed too, so an empty one shows. When the workspace is only on another branch, turn on **Show all repositories**, which lists the account's other repositories, or add the topic on the host. A GitLab instance too old to answer about the file lists by topic alone, and a line under the list says so. As for connecting, **Use a URL instead** takes any URL in the [accepted forms](#connect-a-remote), and **Your own git sign-in (credential manager or SSH key) — another host** is for other hosts and for when no account is signed in.

What happens:

- The repository is cloned into a scratch folder first, and nothing is created in the app until it checks out. `.apiweave/format.json` must be there at a format version this APIWeave knows, and every file the format reads must be valid. Otherwise the open is refused, the message names the file and the problem, and nothing is left behind.
- The workspace is created with the id its `workspace.json` holds, and its projects, workflows and environments are imported. It is a workspace like one you made yourself, never your personal one. If another workspace already has its name's slug, the new one gets `-2` (then `-3`, and so on).
- The clone is moved to `<userData>/git/<workspace id>/`, and the workspace is tracked in **auto** mode, connected to that URL on the branch you chose (or the repository's default). The app switches to it.
- A branch that does not exist is refused with git's own message, and nothing is created. To open a branch the repository's `HEAD` does not name, choose it in the branch list; setting the repository's default branch on the host is only needed if you want **Default branch** to open it.
- Secret values are not in a repository, so the workspace starts with none: set the secrets its `{{secrets.NAME}}` references use, and replace any credential withheld as `<SECRET>`. When the import has something to report — a withheld credential, or a default environment it had to pick — the dialog lists it before switching; with nothing to report it switches straight away. The workspace is already in your list by then: **Open workspace** switches to it, and **Close** leaves you where you are. See [Secrets](#secrets).

**A workspace that is already here.** Workspaces are identified by the id in `workspace.json`, not by their name or URL. If the repository's workspace is already in the app (the one you pushed from this machine, for instance), the repository is cloned into a scratch folder, checked, and removed again: nothing in the app changes. The dialog says **This workspace is already in APIWeave** and names it, and **Open it** takes you to that workspace; **Back** returns to the URL.

**It syncs from then on.** The open imports the repository once, and the workspace is tracked in **auto** mode and connected to that URL on the branch you chose (or the repository's default), so later cycles push your commits and bring in other people's exactly as for any connected workspace; see [Sync with the remote](#sync-with-the-remote).

## Get a repository into CI

Connecting a remote is all a pipeline needs: the app pushes every committed change to it, so a checkout of the connected repository holds the workspace files with the commit subjects as their history. Clone it anywhere and run the repository folder:

```bash
git clone <your remote url> my-tests
apiweave run ./my-tests
```

Only committed changes travel: an auto-mode workspace commits about 30 seconds after your last edit, and in manual mode **Sync now** is what commits and pushes.

**Do not add or change a remote inside the app's own repository** (`<userData>/git/<workspace id>`) by hand, and do not edit or commit in it: **Connect to remote** and **Disconnect** are how its remote is set. Only APIWeave writes there; it is the app's working copy.

## Run a repository in CI

`apiweave run` takes the repository folder directly, with the same importer the app uses, and never needs git installed:

```bash
apiweave run ./tests --env Staging                       # every project
apiweave run ./tests --project "Shop API" --env Staging  # one project
apiweave run ./tests --workflow "Login" --env Staging    # one workflow
```

- **Default: every project**, one after another, in the repository's own order (projects by id). A project with no enabled workflow is skipped with a line on stderr. A workflow that is in no project is not part of a default run: pick it with `--workflow`.
- `--project <name|id>` runs one project. An unknown or ambiguous name exits `2` and lists the projects.
- `--workflow <name|id>` runs one workflow, of the `--project` when given and of the whole repository otherwise, so it can reach a workflow that is in no project.
- `--env` picks one of the repository's environments by name; without it each workflow runs against the environment it was saved with.
- Exit code `0` when everything passed, `1` when a test failed, `2` for a usage or configuration error, such as a missing environment variable or secret, or an invalid file (the message names the file).
- `--bail` also stops the sequence at the first project that did not complete.

A `.aweproject` bundle, a single workflow export and a Postman collection still run with the same command. Every option, the reports and a GitHub Actions job are in [Run Tests in CI](ci.md).

## Not covered in this release

- **Merging goes into the main branch only.** To merge one side branch into another, use your usual git tool; the next sync brings the result in.
- **Local history stays separate.** A workflow's [version history](../features/canvas.md#version-history) in the app is not the git history.

## Troubleshooting

- **If tracking fails because git is not found**, install git and make sure it is on your `PATH`.
- **If connecting fails with an authentication error**, git could not sign in to the host without asking. Sign in once with your usual git tool (or add an SSH key to your agent), then connect again — or [sign in to a GitHub or GitLab account](#git-accounts) and connect as it.
- **If a sync says `APIWeave couldn't get this workspace's account's sign-in`**, the bound account's token could not be read, or the remote does not resolve to one `https://` URL on that account's host. Sign in to the account again or choose another **Account** in Version history; remove a `url.insteadOf` or `pushInsteadOf` rule that rewrites the remote, or an extra `[remote "origin"]` `url` or `pushurl`, or choose **Your own git sign-in**.
- **If signing in with `gh` or `glab` fails**, the dialog shows the tool's last words. A one-time code that expired makes the tool give up waiting; start the sign-in again. GitLab sign-in needs GitLab 17.9 or later and a `glab` whose `auth status --output json` APIWeave can read; a missing tool is said where it is installed from.
- **If the Repository list says `No workspace repository found`**, none of the account's repositories holds an APIWeave workspace on its default branch or was created by APIWeave. Turn on **Show all repositories** to choose another, create one with **Create repository…**, or use **Use a URL instead**.
- **If Git accounts says `gh` or `glab` is too old for APIWeave**, update the tool, then click **Refresh**. Linux distributions often package an old one; the tool's own site has the current version.
- **If connecting says `Commit the workspace once before connecting a remote.`**, the workspace has no commit yet, because git did not know who you are when tracking started. Enter a name and email when the panel asks, then connect.
- **If connecting fails with `That repository already has history…`**, the branch holds something that is not this workspace: no readable `workspace.json`, or another project's history. The workspace was left unconnected; choose the branch that holds this workspace with **Choose branch…**, or create an empty repository and connect to that. A repository holding this same workspace with no shared commit is not this case — it merges two ways (see [Reconnecting a workspace whose history was restarted](#reconnecting-a-workspace-whose-history-was-restarted)).
- **If connecting says `That repository holds a different workspace (…)`**, the repository belongs to another workspace. Open it from git to work on that one, or connect a repository that belongs to this workspace. If the message says the ids differ only in letter case, rename the workspace in the repository's `workspace.json` and connect again.
- **If a sync says `The remote's branch holds history this workspace did not come from…`**, the remote's branch now holds another workspace, or a tree that is not this workspace. Nothing was pushed; **Discard local changes** loads the remote's version and disconnecting keeps this device's. A branch holding this same workspace with no shared commit is merged two ways instead and stops for you.
- **If a sync names a file as `a symbolic link` or `a submodule`**, the remote added or changed a link or a submodule (another repository) at that path. A merge carries links and submodules as they are, never as files: one both sides hold alike, or one the remote left as it was, stays as this device has it, and one the remote removed is removed here too. It never takes a new or changed one from the remote, because that would mean writing it into this device's copy, so it refuses the merge before writing anything, and nothing is pushed. Remove the entry on the remote, or put it back as it was, with your usual git tool, then sync again; or **Discard local changes** to take the remote's version as it is.
- **If a sync names a path as `not a path a repository may hold`**, a commit on one side holds a path into git's own `.git` folder. The merge refuses that commit before writing anything, and nothing is pushed. Remove the entry from the repository with your usual git tool, then sync again.
- **If the sync status says Merge needed**, both sides changed the same field differently, or the copies share no history. **Review merge** opens the merge view: settle each conflict with a copy or with a value you type, then **Finish merge**. The rest of both sides' changes are already combined, and settling the last conflict commits, imports and pushes the merge. If you would rather decide later, leave it — the merge survives restarts, and closing saves the choices you made — or **Abandon merge**: every local commit stays, **Sync now** offers the merge again, and **Discard local changes** is still the way to match the remote.
- **If the sync status says Read-only (a push was refused)**, the host does not accept pushes from your account to that repository, or the branch is protected. The workspace stays read-only — local commits continue, and the remote's changes still come in, merged and committed locally — and read-only clears on the next push that sends commits and succeeds. Check that your account can write to the repository and that the branch is not protected. A fetch the host refuses is not this: it shows as an error, and the workspace is not marked read-only.
- **If opening says `.apiweave/format.json is missing: this is not an APIWeave workspace repository`**, the branch is empty or holds something other than a workspace. Check the URL, and choose the branch that holds the workspace with **Choose branch…**.
- **If opening says `saved by a newer version`**, the repository uses a format version this build does not read. Update APIWeave.
- **If opening names a file as invalid**, the file was edited by hand or has an unresolved merge conflict. Fix that file in the repository; the message names it and the problem.
- **If opening fails with `git clone failed`**, git's own message follows it: an unreachable host, a repository that does not exist, or a sign-in git could not complete without asking. Sign in once with your usual git tool, then try again.
- **If opening says a repository `is already at` a folder `and no workspace in this app claims it`**, `<userData>/git/<workspace id>/` holds a repository no workspace here owns, typically after restoring the app's database from a backup older than the workspace. It may hold commits that are not on the remote, so it is never removed for you. Restore the backup that has the workspace, or, once you are sure nothing in it is needed, move that folder out of `<userData>/git/` and open again. (A folder an open interrupted by a crash left behind is the app's own and is cleaned up on its own, at the next start or by opening again.)
- **If opening says a workspace `differs from` the repository's `only in letter case`**, the repository's workspace id equals one already here except for upper and lower case. Both would share one folder on Windows and macOS, so the open is refused. Change the `workspaceId` in the repository's `workspace.json`, or keep working in the workspace that is already here.
- **If opening says `Another program is holding files in the downloaded repository`**, something such as an antivirus scan or a file indexer had a file of the new clone open. Wait a moment and open again.
- **If a commit asks who you are**, enter a name and email in the panel; they are saved in this workspace's repository only.
- **If `apiweave run` says `.apiweave/format.json is missing`**, the folder is not a workspace repository. Point it at the folder that holds `.apiweave/`.
- **If `apiweave run` names a file as invalid**, the file was edited by hand or has an unresolved merge conflict. Fix that file; the message names it and the problem.
- **If a request sends `<SECRET>`**, the repository holds a withheld credential. Replace it with a `{{secrets.NAME}}` reference in the app.

## Related

- [Run Tests in CI](ci.md): every `apiweave run` option and a GitHub Actions job.
- [Projects](../features/projects.md): project runs and `.aweproject` bundles.
- [Environments and Secrets](../features/environments-and-secrets.md): secrets and how references resolve.
- [The Canvas: Version history](../features/canvas.md#version-history): a workflow's own saved versions.
