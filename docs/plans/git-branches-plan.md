# Branches plan

Test a feature on its own branch in APIWeave, under the same name as the code branch, and merge the tests once the code is merged.

The design is in [git-branches/mockup.html](git-branches/mockup.html): open it in a browser and click through the 11 screens. Screen numbers below refer to it.

**Status:** design approved. all five phases are done.

## The flow

1. Your code is on `feat/checkout-v2`. You tell your agent "test this in APIWeave on the same branch", or click **New branch** yourself.
2. The workspace moves to a `feat/checkout-v2` branch of its own repository. New workflows, edits and runs happen there. `main` does not change.
3. The workspace button turns violet and shows the branch name.
4. Your code's pull request is merged. The menu behind that button says so and offers **Review and merge**.
5. One click merges the tests into `main`, pushes, and deletes the branch.

## What existed before phase 1

| Piece | State |
| --- | --- |
| Switching to a branch the remote already has | Works, but only from Settings, and it loses data (below) |
| Creating a branch, or switching without a remote | Missing |
| Merging one branch into another | Missing. The field-by-field merge and its view exist, but only for "this device" against "the remote" |
| Showing the branch outside Settings | Missing |
| Branches for agents (MCP) | Missing, and git is deliberately closed to agents today |

### The bug phase 1 fixes: switching branches deleted local data

A switch deleted every record the target branch does not have, and the database deleted that record's local data with it. A throwaway test confirmed it: switch from `main` to a branch without a workflow and an environment, then back. The workflow file returned. Its run history and the environment's secret were gone.

Earlier versions of the workflow went the same way. A feature branch always holds records `main` lacks, so this would have hit on every switch.

## Decisions

### 1. One branch open per workspace, like `git switch`

The workspace shows one branch at a time, and switching replaces its contents. A workflow keeps its id on every branch, so its runs, secrets and earlier versions stay with it, including after the merge.

The limit: two agents cannot work on two branches of the same workspace at once. When one opens another branch, the other's next change is refused with a clear message. Opening branches side by side, like `git worktree`, needs a separate copy of each record with its own id, and is a much larger change. It can be added later without undoing this plan (see Later).

### 2. `main` never holds a half-finished merge

Merging is two steps:

1. **Update the branch from `main`.** Conflicts are settled here, on the branch, in the merge view that exists.
2. **Merge into `main`.** The branch already contains `main`, so this step cannot conflict. APIWeave builds the merge commit, pushes it, and moves the local `main` only after the host accepts it.

If the host refuses because `main` is protected, there is nothing to undo, and the screen offers a pull request (screen 10). If someone pushed to `main` in between, step 1 runs again.

### 3. An agent can open, create and merge branches

Before phase 4 no git operation was reachable over MCP, so that an agent could not push a workspace somewhere you did not choose. That stays true. Four tools are added:

| Tool | Does |
| --- | --- |
| `branches_status` | Current branch, `main`'s name, the other branches, what changed |
| `branches_use` | Switches to a branch by name, creating it when it does not exist |
| `branches_merge` | Updates the open branch from `main`, settles conflicts, and merges it into `main` |
| `branches_delete` | Deletes a branch whose work is already on `main` |

Deleting an unmerged branch, discarding changes, connecting a repository and choosing an account stay with you, and a protected `main` still needs a pull request. An agent merges when you ask it to. In automatic mode a branch's commits are pushed to the repository you already connected, as edits to `main` are today.

### 4. An agent's edits cannot land on the wrong branch

If you switch to `main` while an agent is still working on the feature, its next edit would silently land on `main`. So APIWeave remembers which branch each agent connection is working on, and refuses a write or a run when the workspace has moved. The error names both branches, and the agent goes on by calling `branches_use` with the one its task belongs on. Before you switch away from a working agent, a dialog says so (screen 6).

A client that sends single requests without a session has no memory to check, so this guard does not cover it.

### 5. The workspace button shows the branch

On `main` the button's second line reads `main`, in the normal colour. On any other branch the line and the button's outline turn violet and show that branch's name (screen 4). It is at the top of the sidebar on every page.

Nothing else in the window changes: no bar, no window frame, no marks in the lists and no label in the status bar. What to do about the branch is in the menu the button opens (screen 9).

Violet is already in the palette, for canvas branch edges. `DESIGN.md` limits strong colours to status, methods and the accent, so it gets one new rule: violet means "not on `main`".

### 6. One switcher for repository and branch

The workspace menu becomes two columns: workspaces with their repository on the left, branches of the selected one on the right (screen 2). Going from repository A on `main` to repository B on `fix/vat` is one click. **Ctrl+Shift+B** opens it, and typing a new name offers to create the branch.

I read "git switch from repository A to repository B" as moving between workspaces that each have their own repository. Pointing one workspace at a different repository is still **Disconnect**, then **Connect to remote**.

## Phases

Each phase ships on its own and leaves the app working.

### Phase 1: safe switching (done)

No new screens: creating a branch works in the engine, and gets its button in phase 2. Fixes the data loss and removes the limits that would block daily use.

- Records the target branch lacks are **set aside** instead of deleted: hidden from every list, lookup and agent tool, with runs, secrets and versions intact. They come back when a branch that has them is opened. Merging or pulling a real deletion still deletes.
- Deleting a record sets it aside too, on `main` as on any other branch, because another branch may still have it. An untracked workspace has no branches, so there it is deleted at once.
- A set-aside record is deleted for good once no branch holds it, neither here nor on the remote as last fetched. This is checked after every commit that had edits to record, and after every switch and pull, so with `main` alone a deleted record is gone as soon as the deletion is committed. Nothing is deleted when git reports a damaged branch, or the main branch cannot be found or is not known yet.
- A workspace tracked before branches existed does not know which branch is its main one, because it may have had another one open. APIWeave asks its remote for the default branch once, at the first sync that reaches it. Until then nothing can be reviewed, merged or deleted against `main`. Without a remote the open branch is the main one.
- Switching works with commits that are not pushed, without a network, and without a remote. The commits stay on their branch.
- Create a branch from `main` or from the current one. Uncommitted edits move with you to a new branch, and are committed to the old one when switching to an existing branch.
- Read-only, last error and sync state belong to a branch, so a protected `main` does not mark a feature branch read-only. A branch left read-only, or apart from its remote copy after an abandoned merge, is that way again when it is reopened.
- A switch is refused while a run or a recording is in progress, and saves the open canvas first.
- Every run records its branch from now on. Older runs cannot be labelled afterwards.

Touches: a migration (set-aside flag on four tables, branch on runs, main branch name on the workspace), the four record repositories, `workspace_repo_import.ts`, `git_sync_service.ts`, `RunRepository.ts`.

Main risk: a query that forgets the set-aside flag would show hidden records. The filter lives in the repositories, where all but two of the 26 statements that read or update these tables are. Run lists read a different table, so they need the same filter added.

### Phase 2: see it and switch it (done)

- The violet workspace button (screen 4), which also has to read as violet when the sidebar is collapsed to icons.
- The two-column menu, New branch dialog, shortcut and command palette entries (screens 1 to 3). On a branch, the menu starts with that branch and what can be done with it (screen 9).
- **Switch branch…** in Settings opens the same menu, and its old dialog is removed.
- Home, run lists and project runs show the runs of the branch that is open, so a failing feature does not turn `main` red. **Clear history** clears only those.
- Opening the menu lists the branches at once and asks the remote in the background. A switch cancels that request rather than waiting for it.
- Branch names that differ only in case are refused, because Windows and macOS can take them for the same branch.

### Phase 3: review and merge (done)

- Review page: every change next to that workflow's last run on this branch (screen 7).
- **Update from main**, with the merge view naming the two branches instead of Yours and Remote (screen 8). Cancelling returns the branch to where it was.
- **Merge into main** and **Delete the branch after merging** (screen 11).
- **Open pull request** opens the host's page in your browser with the branches filled in (screen 10).
- A branch merged on the host is recognised, squash merges included, and offered for deletion. A fast-forward merge, or a squash merge whose fields `main` has changed since, is not.
- A merge takes only what the review showed: if the branch or `main` changed since, it asks for another look.
- Not built from the mockup: the inline diff, node counts and the code pull request's status.

The checks on the review page inform and never block. That includes a secret the branch needs that exists only on this computer, because secrets are never written to the repository.

### Phase 4: agents (done)

- `branches_status`, `branches_use`, `branches_merge`, `branches_delete` and the wrong-branch guard.
- The agent guide says to use the code branch's name when asked to test a feature. An agent launched from APIWeave is told both branch names when it starts.
- A notice with **Switch back** when an agent changes branch (screen 5).
- Switching, creating and merging are refused only where data is at stake: a run or recording in progress, another agent in the middle of a change, a waiting merge, or edits the window cannot save.

### Phase 5: follow the code branch (done)

- Link a code folder to a workspace. APIWeave only reads from it.
- When the code moves to another branch, offer to switch to or create the matching one. It never switches by itself.
- When the code branch's pull request is merged, the menu says so (screen 9). This asks GitHub or GitLab through the account you are signed in with, because local git cannot recognise a squash merge.
- A CI recipe in the docs: a pull request runs the tests from the branch with the same name, or `main` when there is none.

## Later

**Branches side by side**, each in its own window or tab, so two agents can work on one workspace at once. Worth doing if agents often move each other's workspace.

## Known limits

- Run limits count every branch of a workflow together, so many runs on one branch can push out the oldest ones of another.
- Merging a branch moves its runs to `main`, because they tested what `main` now holds. Deleting one that was never merged deletes its runs too.
- A record moved to another workspace stops any branch that still holds it from opening, until it is moved back.
- A password typed straight into a request is never written to git. If one branch deletes that request and you switch back to the other, the request returns with `<SECRET>` in its place. References such as `{{secrets.NAME}}` are not affected.
- Environment values are part of a branch. Secret values are not: they are shared by every branch on this computer.

## Tests

One test per behaviour, against real git as the current branch tests do:

- Phase 1: switch away and back keeps runs, secrets and versions; a set-aside workflow is invisible to lists, search and agent tools; switching offline with unpushed commits; a failed switch leaves everything as it was.
- Phase 2: a violet button on a branch, a plain one on `main`; one click changes workspace and branch.
- Phase 3: a conflict is settled on the branch and `main` stays untouched; a refused push leaves `main` unmoved; `main` moving during the merge; a squash merge is recognised.
- Phase 4: an agent's write is refused after the user switches; a merge settles conflicts and never bypasses a protected `main`; an unmerged branch is not deleted; no discard, remote or account tool is published.
- Phase 5: the offer appears when the code branch changes, and nothing in the code folder is written.

## Decided

1. One branch open at a time per workspace.
2. An agent may switch the branch without asking. You get a notice with **Switch back**. It may also create and merge branches.
3. The violet workspace button is the only sign of the branch: no bar, frame, marks or status bar label.
