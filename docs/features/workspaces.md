# Workspaces

*A workspace is the container every other resource belongs to. This page covers what it holds, the switcher at the top of the sidebar and its branches, creating one and opening one from git, switching, and moving or copying workflows, projects, environments and secrets between workspaces.*

## Prerequisites

- The app is open. A personal workspace is created on first launch, so there is always one to start from.
- [Concepts](../getting-started/concepts.md) for workflows, projects, environments and secrets.
- For **Open from git…**, a GitHub or GitLab account signed in to the `gh` or `glab` CLI; see [Git Workflows](../guides/git-workflows.md).

## Table of Contents

- [What a workspace holds](#what-a-workspace-holds)
- [The workspace switcher](#the-workspace-switcher)
- [Create a workspace](#create-a-workspace)
- [Open a workspace from git](#open-a-workspace-from-git)
- [Switch workspaces](#switch-workspaces)
- [Move a workflow or a project](#move-a-workflow-or-a-project)
- [Move or copy an environment](#move-or-copy-an-environment)
- [Move or duplicate a secret](#move-or-duplicate-a-secret)
- [Renaming and deleting a workspace](#renaming-and-deleting-a-workspace)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## What a workspace holds

Everything you create is scoped to one workspace:

| Resource | Scope |
| --- | --- |
| Workflows and their runs | One workspace |
| Projects, and the workflows in them | One workspace |
| Environments | One workspace |
| Secrets | One workspace, or one environment inside it |
| Node presets | One workspace |
| Version history | One workspace |
| Agent sessions and custom agent definitions | One workspace |

A reference between resources only resolves inside a workspace: a workflow's selected environment, its project, and the target of a Call workflow node must all live in the same workspace as the workflow. That rule is what makes moving work between workspaces a deliberate operation rather than a copy, and the sections below say exactly what a move clears.

Workspaces are local structures. No account is required to create one, and nothing leaves your machine unless you connect a git remote.

## The workspace switcher

The switcher sits at the top of the sidebar, above the section list, and reads as that list's heading. It names the current workspace and, under it, the open branch of a git-tracked workspace, or else where the workspace lives:

| Second line | Meaning |
| --- | --- |
| A branch name | The open branch of a git-tracked workspace. It turns violet when it is not the main branch |
| **Personal workspace** | The workspace created for you on first launch |
| **On this device** | Any other local workspace |

Click it, or press **Ctrl+Shift+B** (**⌘⇧B** on macOS), to open it. **Workspaces** are listed on the left. Each row shows the workspace's name, its source (the repository when it has a remote), its branch when that is not the main one, a sync indicator when its history is tracked in git, and a dot on the current one. Choosing a row switches to it.

On the right are the branches of the selected workspace, with a **Find or create a branch…** field. A workspace without version history says so there instead. See [Choose and switch branches](../guides/git-workflows.md#choose-and-switch-branches) and [Review and merge a branch](../guides/git-workflows.md#review-and-merge-a-branch). The browser version of APIWeave lists workspaces only.

![The workspace switcher with its workspaces, branches and New workspace](https://apiweave.app/media/screens/organize-workspace-switcher.webp)

At the bottom of the panel are these actions:

- **New workspace**
- **Open from git…**, in the desktop app
- **New branch**, when the selected workspace has version history

## Create a workspace

1. Open the workspace switcher and choose **New workspace**.
2. Fill in **Workspace name**. The **Slug** fills in from the name as you type; it is used in workspace URLs and accepts lowercase letters, numbers and hyphens only, and must start and end with a letter or number.
3. Optionally fill in **Description**.
4. Leave **Sync with GitHub or GitLab** on to create a repository for the workspace, or turn it off to keep the workspace purely local. The switch is on by default when you are signed in to a GitHub or GitLab account; the fields below it are **Account**, **Owner**, **Repository name** and **Visibility**.
5. Choose **Create workspace**.

The dialog's own summary says what you are making: "A workspace groups its own workflows, projects, environments and secrets. Everything stays on this device." The new workspace is created and switched to. If you turned sync on, the repository is created and connected in the same step; if git still needs an author or the sync did not finish, the dialog says so and offers **Open Version history** to complete it.

## Open a workspace from git

**Open from git…** clones a workspace repository into the app and switches to it. Pick the remote and, optionally, a branch. A repository whose workspace is already in APIWeave is reported as such, and opening it switches to the existing workspace instead of making a second copy. A clone with import warnings lists them before you decide to switch.

The full flow, the branch chooser and what happens to a workspace whose history was restarted are in [Git Workflows](../guides/git-workflows.md#open-a-workspace-from-git).

## Switch workspaces

Pick another workspace from the switcher. Three things change together:

- The sidebar's workflow and project lists reload for the new workspace.
- The environment list used by the run picker reloads.
- The middle column shows the new workspace's state: its open tab when it has one, otherwise its Home page. Tabs you opened elsewhere stay in the tab store, so switching back restores them rather than discarding your place.

The theme, canvas preferences and the other app settings do not change: they are per-machine, not per-workspace.

## Move a workflow or a project

Right-click the row in the sidebar and choose **Move to workspace…**. The dialog asks for a **Destination workspace** and, for a workflow, an optional **Project in the destination**. Choose **Move**.

A move relocates the item; it does not copy it. Two consequences follow from the one-workspace rule:

- A moved **workflow** leaves its current project behind, because a project belongs to one workspace. If you name a project in the destination it is attached there instead.
- A moved **project** takes its workflows with it. Those workflows stay in the project, and the project stays whole.

The dialog lists what will be cleared before you confirm, under **This move cannot be undone by moving it back**:

| Cleared | Applies to |
| --- | --- |
| The selected environment | Every moved workflow |
| The old project | A lone workflow |
| Call workflow targets that stay behind | A workflow, or a project's workflows where the target is outside the project |

Calls between two workflows that move together survive. Everything else is cleared rather than left dangling, so the moved workflow opens and saves normally in its new home.

## Move or copy an environment

**Settings › Environments** lists environments by workspace. In the active workspace's group each row offers edit, **Set \<name\> as default**, **Duplicate \<name\>**, **Move \<name\> to another workspace** and delete; the other workspaces' rows list their environments with the two transfer actions only.

Moving an environment:

- Carries its variables, and carries its environment-scoped secrets with it, re-homed onto the destination workspace.
- Clears the environment from every workflow in the source workspace that had it selected.
- Clears the link on sibling environments that extended it as their base, and clears its own base environment, because a base must live in the same workspace.
- Drops its claim on being the workspace default. It does not become the destination's default.

Duplicating an environment asks for **Name of the copy** and a **Destination workspace**, which defaults to the workspace it is already in. The copy gets the variables, the description and the Swagger doc URL. It does not get secrets: they must be re-entered on the copy before a workflow can authenticate through them. The copy is never the workspace default, and a copy into another workspace leaves its base environment behind.

## Move or duplicate a secret

**Settings › Secrets** shows a group per workspace, with the active workspace first. Each workspace-scoped secret row has two transfer actions:

| Action | What happens |
| --- | --- |
| **Move to another workspace** | The encrypted value moves with it and stops resolving in the workspace it leaves. A workflow there that reads `{{secrets.NAME}}` is refused before it runs, and the Missing environment variables and secrets dialog names it, until the secret is back or duplicated into that workspace |
| **Duplicate to another scope** | The copy holds the same credential, still encrypted at rest, and works in the destination workspace too. Deleting one of the two does not revoke the other |

The duplicate dialog asks for **Name of the copy** and a **Destination workspace**, which defaults to the workspace the secret is already in. A name already taken in the destination is refused rather than overwritten. Because a secret value can never be read back, the copy is the only way to have the same credential in two places.

Environment-scoped secrets are managed from the environment's editor; see [Environments and Secrets](environments-and-secrets.md).

## Renaming and deleting a workspace

There is no workspace rename or delete control in this release. Create a new workspace for a new name or a clean slate, and move the workflows and projects you want to keep into it.

## Troubleshooting

- **If a workflow is missing after switching**, it belongs to a different workspace. Use the switcher to return to the workspace that owns it.
- **If a moved workflow's request stopped resolving a variable**, the move cleared its selected environment. Re-select an environment in the canvas toolbar.
- **If two workspaces hold the same workflow**, one was copied rather than moved: a move relocates the workflow and a duplicate in another workspace can only come from a copy.
- **If an environment's secrets are missing after a duplicate**, that is expected: a duplicated environment carries variables but never secrets. Re-enter them on the copy.
- **If a run is refused after a secret move**, the dialog reads Missing environment variables and secrets. The secret moved with its value and no longer resolves in this workspace; move it back, or duplicate it into this workspace from **Settings › Secrets**.
- **If Move to workspace… reports that there is no destination**, the app has only one workspace. Create another from the switcher first.

## Related

- [Tour of the App](app-tour.md): the sidebar, its row menus, and the switcher's place in the window.
- [Projects](projects.md): the project that groups workflows inside a workspace.
- [Environments and Secrets](environments-and-secrets.md): environments, inheritance and the secret store.
- [Git Workflows](../guides/git-workflows.md): tracking a workspace, and opening one from a repository.
