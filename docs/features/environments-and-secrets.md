# Environments and Secrets

*How APIWeave stores environments and secrets on your local machine. Covers the two pages under Settings, variable import and export, inheritance, the encrypted secret store, and the scope chain that resolves `{{secrets.NAME}}`.*

## Prerequisites

- [Concepts](../getting-started/concepts.md), especially the Environment and Secret definitions.
- A working APIWeave desktop app. See [Installation](../getting-started/installation.md) if you have not set it up yet.

## Table of Contents

- [What Is an Environment](#what-is-an-environment)
- [The Environments Page](#the-environments-page)
- [Creating and Editing an Environment](#creating-and-editing-an-environment)
- [Environment Rows and Actions](#environment-rows-and-actions)
- [Environment Variables](#environment-variables)
- [Import and Export Variables](#import-and-export-variables)
- [Environment Inheritance](#environment-inheritance)
- [The Secrets Page](#the-secrets-page)
- [Secret Scopes](#secret-scopes)
- [The Scope Chain](#the-scope-chain)
- [Metadata-Only Display](#metadata-only-display)
- [Libsodium Write-Only Ingress](#libsodium-write-only-ingress)
- [Selecting an Environment for a Run](#selecting-an-environment-for-a-run)
- [Before a run: missing variables and secrets](#before-a-run-missing-variables-and-secrets)
- [Swagger Doc URL](#swagger-doc-url)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## What Is an Environment

An environment is a named bundle of variables on your local machine. Every environment lives in the SQLite database under your user data directory and belongs to exactly one workspace. A run uses the environment you select for that workflow. The canvas toolbar's environment selector doubles as a per-machine convenience: the environment you last picked there is remembered on this machine and preselected for new workflows. The effective environment is the one whose variables feed `{{env.*}}` and whose secret store wins the scope chain for `{{secrets.*}}`.

In a git-tracked workspace, environments and their variables belong to the open branch. Secret values are shared by every branch on this computer. See [Choose and switch branches](../guides/git-workflows.md#choose-and-switch-branches).

Each environment holds:

- **Name and description** for display on the Environments page and in the toolbar selector.
- **Variables**, a flat key/value map that resolves into `{{env.NAME}}` placeholders at run time.
- **An optional base environment** it inherits plain variables from. See [Environment Inheritance](#environment-inheritance).
- **An optional Swagger or OpenAPI URL** used by the importer when this environment is active.

## The Environments Page

Both pages live under **Settings** in the sidebar, in the **Workspace** group: **Environments** and **Secrets**. **Settings** opens on **Environments**.

The Environments page lists one collapsible card per workspace. The card for the workspace you are in is expanded and reads **Active · editable here**; every other card is collapsed and reads **Copy or move only**. An environment in a **Copy or move only** card can be copied or moved, but not edited or deleted from here.

![Settings › Environments with the active workspace's environments card](https://apiweave.app/media/screens/secrets-environments-page.webp)

Each row is one environment, and selecting it shows its details in the card on the right: **Workspace**, **Description** (when set), **Variables** (the count and the first five names), and **Base environment** (when one is set).

## Creating and Editing an Environment

1. Open **Settings → Environments**.
2. Click **New environment** in the page header, or in the empty state.
3. Fill in the form. **Name** is required.
4. Click **Create environment**. The environment appears in its workspace's card and in the canvas toolbar selector.

Selecting **Edit** on an existing row opens the same form, whose Details card reads **Editing \<name\>**; **Save changes** writes the changes, **Cancel** leaves without writing.

### Environment form fields

- **Name**: shown on the page, in the details card, and in the toolbar selector.
- **Swagger doc URL**: optional. A document URL used by the canvas **Refresh from OpenAPI spec** action when this environment is active. See [Swagger Doc URL](#swagger-doc-url).
- **Description**: optional text shown under the environment's name.
- **Base environment**: another environment in the same workspace whose plain variables this one inherits. Defaults to **None**.
- **Inherited variables**: read-only rows from the base chain, each labelled `from <name>` and marked `overridden below` when this environment defines the same name.
- **Environment variables**: the key/value editor. Type a **Variable name** and **Value**, then click **Add variable** or press Enter. Saving the environment also takes a variable that is typed but not added yet. Double-click a row, or click its pencil button, to edit; Enter saves and Escape cancels. The X removes a row. A name that already exists is refused with "Variable already exists".
- **Secrets**: only in the editor for an existing environment. The **Manage** button opens the environment's secret panel. See [Secret Scopes](#secret-scopes).
- **Import variables…** and **Export .env**: **Import variables…** appears only for an existing environment; **Export .env** is also available while creating, once the form has a variable. See [Import and Export Variables](#import-and-export-variables).

The form has no workspace picker: an environment stays in the workspace it was created in until you use **Move to another workspace**.

## Environment Rows and Actions

Each row has icon buttons, and every tooltip names its row: **Edit \<name\>**, **Set \<name\> as default**, **Duplicate \<name\>**, **Move \<name\> to another workspace**, and **Delete \<name\>**. **Edit**, the star and **Delete** are offered only in the active workspace's card; **Duplicate** and **Move** are offered everywhere, because those are the two operations that legitimately cross the workspace border.

### The Default Environment

An environment that is the workspace's default wears a **Default** badge with a star. Choosing another clears the flag on the previous one.

Every environment that is not the default carries a star button in the active workspace's card, with the tooltip **Set \<name\> as default**. Click it to move the badge: the flag is cleared on every other environment in the workspace, and a toast reads `"<name>" is now the default environment`. The environment form has no field for it, and a **Copy or move only** card offers no star.

A project run preselects the workspace default until you pick another environment for that run; with no default, it preselects **No environment**. A workflow run still uses the environment chosen in the canvas toolbar, or none. That toolbar choice is also remembered on this machine and preselected for new workflows, whether or not it is the **Default**.

The default is saved with the workspace. The environment's file in the version-history repository carries `isDefault: true`, so the next commit or sync writes the new choice, and another machine that opens the repository reads it. A repository that marks no environment as the default has one chosen by id, and the import reports the choice.

The default cannot be deleted. Its **Delete** button is disabled, and the tooltip reads **\<name\> is the default environment and cannot be deleted**. Set another environment as the default first.

### Duplicate an Environment

**Duplicate \<name\>** opens **Duplicate environment "\<name\>"**.

- **Name of the copy** starts as `<name> (copy)`.
- **Destination workspace** starts on the workspace the environment is already in.
- The notice **What the copy gets** states the rules: variables and description are copied; secrets are not, so re-enter them on the copy before running against it; the copy is never the workspace default. The copy also keeps the Swagger doc URL, and the base environment when it stays in the same workspace. Copying into another workspace leaves the base environment behind, because a base must live in the same workspace.

Click **Duplicate**. The copy appears in its card with the variables, and the page reports it as `Duplicated as "<name>"`.

### Move an Environment

**Move \<name\> to another workspace** opens **Move environment "\<name\>" to another workspace**. Pick the destination and click **Move**.

The dialog lists what the move changes, under **This move cannot be undone by moving it back**:

- Workflows in the old workspace that selected it have their environment selection cleared.
- Environments in the old workspace that extend it lose that base.
- It leaves its own base environment behind and stops being the workspace default.

Environment-scoped secrets are not in that list because they travel with the environment, re-homed onto the destination workspace.

### Delete an Environment

**Delete \<name\>** opens a confirmation titled **Delete \<name\>?** with the message "Workflows that select it fall back to no environment. This cannot be undone." Click **Delete** to confirm.

Deletion is immediate. The environment's own secrets are deleted with it; workspace secrets are untouched. Workflows that had it selected lose that selection.

## Environment Variables

Variables are plain key/value strings or numbers. They are stored in the environment document and resolved at run time in the order described in [Placeholders Reference](../reference/placeholders.md#environment-variables).

Common patterns:

- **Base URLs** for the host under test, such as `BASE_URL` and `AUTH_URL`.
- **Versioning constants** such as `API_VERSION=v2` referenced as `{{env.API_VERSION}}`.
- **Timeouts and limits** for non-secret knobs you want to vary per stage.
- **Feature flags** you want to toggle between environments without editing the canvas.

Example variables for a typical staging environment:

```text
BASE_URL=https://api.staging.example.com
API_VERSION=v1
TIMEOUT_SECONDS=30
```

Use the values in any request field, header, or body:

```text
{{env.BASE_URL}}/users
{{env.BASE_URL}}/orders/{{variables.orderId}}
```

Variables are not encrypted. They are suitable for non-sensitive configuration. Anything that should stay secret belongs in a secret, not a variable.

## Import and Export Variables

### Import variables

**Import variables…** appears in an existing environment's editor. It opens a dialog titled **Import variables: \<name\>** with a file field labelled **.env, JSON object or Postman environment**. Nothing is written until you pick a file and click **Import \<n\>**.

The file can be:

- **A .env file**: `KEY=value` lines, with an optional `export` prefix (`export KEY=value`), `#` comments (on their own line, or after an unquoted value), and single, double or backtick quotes. Quoted values may span several lines; inside double quotes `\n`, `\r`, `\t`, `\"` and `\\` are escapes. When a key appears twice, the last value wins. The CLI's `--env-file` and `--secrets-file` read dotenv files with the same rules.
- **A flat JSON object**, such as `{ "BASE_URL": "https://api.test", "PORT": 8080 }`. Numbers and booleans become text and `null` becomes an empty value. A nested object or array is refused with the key that holds it, because a variable is one text value: flatten the file first.
- **A Postman environment export** (`*.postman_environment.json`). Disabled entries are skipped.

Names are imported as a placeholder can reference them: every character other than a letter, digit or underscore becomes `_`, and a name starting with a digit gets a leading `_` (`api-key` → `api_key`, `1st` → `_1st`). The preview shows the final name. This is the same renaming the Postman collection import applies, so a collection and its environment agree. When two keys end up with the same name, the last one wins.

Each row is marked **New**, **Changed**, **Unchanged** or, for a name this environment already stores as a secret, **Replaces secret**. A **Changed** or **Replaces secret** row is written only when **Overwrite existing values (otherwise they are kept)** is on; otherwise it is kept and the dialog counts it at the bottom. **Unchanged** rows are skipped either way.

Each row has a **Secret** toggle. Keys that look like credentials (`API_KEY`, `DB_PASSWORD`, `CLIENT_SECRET`, `*_TOKEN`, and so on), values that look like bearer tokens, JWTs or live API keys, and Postman entries of type `secret` start with it on. A secret's value is masked in the preview. On import it is sealed into this environment's secret store (`{{secrets.KEY}}`), never written as a plain variable, and never shown again. Secrets are stored at once; imported plain variables are added to the form, so click **Save changes** to keep them.

The confirm button reads **Import \<n\>**, where *n* is the number of values the import will write.

The preview uses a sample `.env` file; **Import** has not been pressed.

![The Import variables preview with New and Changed rows and the per-row Secret toggle](https://apiweave.app/media/docs/secrets-import-preview.webp)

A worked example. **Staging** already holds `BASE_URL=https://api.staging.example.com`. The file `staging.env` holds three lines:

```text
BASE_URL=https://api.staging.example.com
TIMEOUT_SECONDS=30
API_KEY=sk_live_51H8xQ2w
```

Pick the file. The dialog lists three rows:

- `BASE_URL`, marked **Unchanged**.
- `TIMEOUT_SECONDS`, marked **New**.
- `API_KEY`, marked **New**, with **Secret** already on because the name and the value look like a credential. Its value shows as `•••••••• (stored as a secret)`.

Click **Import 2**. `TIMEOUT_SECONDS` is added to the form and `API_KEY` is sealed into Staging's secret store; the toast reports one variable and one secret and reminds you to save the environment. Click **Save changes** to keep `TIMEOUT_SECONDS`. The secret is already stored and is used as `{{secrets.API_KEY}}`.

Import the same file again: `BASE_URL` and `TIMEOUT_SECONDS` are **Unchanged**, and `API_KEY` is **Replaces secret**. With **Overwrite existing values (otherwise they are kept)** off, the stored value is kept; turn it on to replace it.

### Export .env

**Export .env** downloads the environment's plain variables as a `.env` file named after the environment (or `environment.env` when the form has no name). The button is disabled when the environment has no plain variables.

The file imports back unchanged. Secrets are never exported. A key that is not a valid `.env` name (letters, digits, `_`, `.` and `-`, not starting with a digit) is left out with a comment saying so.

## Environment Inheritance

Ten environments that share 90% of their variables do not need ten copies of those variables. An environment can extend a **Base environment** in the same workspace and define only what differs.

At run time the effective variable set is the whole chain merged from the root down, with each descendant overriding the names it redefines:

```text
base            HOST=api.example.com   REGION=us   TIMEOUT=30
  └─ staging    HOST=api.staging.example.com
       └─ staging-eu   REGION=eu

Running against staging-eu resolves:
  HOST=api.staging.example.com   (from staging)
  REGION=eu                      (from staging-eu)
  TIMEOUT=30                     (from base)
```

Set it from the environment editor's **Base environment** picker. The editor then shows the chain's variables under **Inherited variables**, above your own, each group labelled `from <name>` and read-only. A name you also define locally is marked `overridden below`, so the effective set is visible without running anything.

Two things to know:

- **Plain variables only.** Secrets are not inherited. `{{secrets.NAME}}` still resolves through the fixed `environment > workspace` chain described in [The Scope Chain](#the-scope-chain), which inheritance does not touch. An environment that extends another does not gain access to its base's secrets.
- **Loops are refused.** An environment cannot extend itself, cannot extend an environment outside its workspace, and cannot extend one whose own chain leads back to it. The picker hides those choices and the write is rejected with a validation error if something tries anyway. Chains are followed at most 8 levels deep.

## The Secrets Page

Open **Settings → Secrets**. Like the Environments page, it shows one collapsible card per workspace, with the active workspace expanded and editable and every other card marked **Copy or move only**.

Only workspace-scoped secrets are listed. A secret stored under an environment lives with that environment and is managed in its editor. See [Secret Scopes](#secret-scopes).

Each row shows the secret's name and the date it was last updated. Select a row to show its details on the right.

### Adding a Secret

1. Click **Add secret** in the page header.
2. In the dialog **Add workspace secret**, enter a **Secret name** such as `HTTPBIN_AUTH`. The hint is "Letters, digits, underscores — must start with a letter or underscore"; anything else is refused.
3. Enter the **Secret value** in the password field. It is encrypted before the write leaves the renderer.
4. Click **Add secret**.

There is no scope picker: the dialog stores into the workspace you are in. To store a secret under an environment, add it from that environment's editor.

![The Add workspace secret dialog with its Secret name and Secret value fields](https://apiweave.app/media/screens/secrets-add-secret.webp)

The row appears with its update date, and selecting it opens the details card.

## Secret Scopes

Secrets live at one of two scopes:

| Scope | Visible to |
|-------|------------|
| `workspace` | Any workflow in the workspace on this machine |
| `environment` | Workflows that select the environment |

A stored secret cannot be re-scoped in place. From the Secrets page, a workspace secret can be duplicated under a new name in the same or another workspace, or moved to another workspace. An environment's own secrets are added and managed with that environment:

1. Open the environment's editor and find the **Secrets** section.
2. Click **Manage**. The panel **Secrets: \<name\>** lists each stored name with **Set value** and a remove button.
3. To add a name, click **Add secret** in the panel's **Secrets** card, or in its empty state. The form **Add secret to \<name\>** saves the name and value straight into this environment. A name the environment already holds is refused with `A secret named "NAME" already exists here`; use **Set value** on that row to replace its value. The empty state reads "Add a secret here, or import variables from a .env, JSON or Postman file."

An environment's secrets resolve only for runs that select it, and they are deleted with the environment.

### Duplicate and Move a Secret

Each row's icon buttons read **Duplicate to another scope**, **Move to another workspace**, and **Delete \<name\>**.

- **Duplicate to another scope** opens **Duplicate secret "\<name\>"**. **Name of the copy** starts as `<name>_COPY`, and **Destination workspace** starts on the workspace the secret is already in. The notice **The value is copied** says the copy holds the same credential, that a name already taken in the destination is refused rather than overwritten, and, for another workspace, that deleting one copy does not revoke the other.
- **Move to another workspace** opens **Move secret "\<name\>" to another workspace** and warns that the encrypted value stops resolving in the workspace it leaves, so runs there that use `{{secrets.\<name\>}}` are refused before anything is sent, until a secret of that name has a value in their scope again.
- **Delete \<name\>** opens **Delete secret** with 'Are you sure you want to delete "\<name\>"? This action cannot be undone.'

Both duplicate and move place the secret in the destination workspace's workspace scope.

## The Scope Chain

`{{secrets.NAME}}` resolves through a fixed chain, with the first scope that declares the key winning:

1. The selected environment's secret store.
2. The workspace secret store.

The chain is fixed and lives entirely on your machine. There are no other scopes. The chain is read-only: once a secret is written it can be deleted or overwritten through the write flow, but never read back.

## Metadata-Only Display

The **Secrets** page and the environment's **Secrets: \<name\>** panel show metadata only. The page lists each name with its update date; the panel lists each name with "Value is encrypted". Selecting a workspace secret opens a details card with:

- **Workspace**: the workspace that owns the secret.
- **Key name**: the name `{{secrets.NAME}}` uses.
- **Status**: `Set · encrypted and write-only`.
- **Created** and **Updated**: local date and time.
- **Key ID**: the label of the scope the value is filed under, which is `sealed-box:` followed by the scope type and its id.

The plaintext value and the ciphertext never appear in the UI.

A read API that returns the plaintext is not part of the surface. Treat any tool that claims to return a plaintext value as a security bug.

## Libsodium Write-Only Ingress

The renderer encrypts a new value against the install's public key with a Libsodium sealed box before the write request leaves. **Secret value** is a password field: what you type or paste is encrypted in the renderer, and the main process never accepts a plaintext secret value on a write path. The write flow is the only path to add a secret.

```text
1. UI fetches the install's public key.
2. UI encrypts the value with a sealed box.
3. UI sends the ciphertext to the main process over IPC.
4. Main process stores the sealed ciphertext verbatim. No plaintext reaches it.
```

After the write, the UI clears the in-memory value state, the dialog closes, and the metadata list updates. At run time, the main process opens the sealed box with the key derived from the per-install keyfile and substitutes the plaintext into the request field, header, or body. The masking layer scrubs the plaintext before the result is written to the database, so the run history holds the request shape with the secret replaced by a `<SECRET>` placeholder. That covers every place the value can surface: the request URL, headers and body, the response headers and body (an API that echoes your `Authorization` header back), extracted variables, and error and assertion messages. The value is found as written, URL/form-encoded (including `+` for space), backslash-escaped (JSON, YAML or JavaScript), HTML-entity escaped or YAML-quote escaped, including mixed and nested encodings, in base64 when it is long enough, in a `Basic` credential, and as a JSON number. A secret of 12 or more characters, or of 6 or more that are not all letters, is also masked when it is written in another case (not inside base64 or a `Basic` credential). Snapshot baselines are masked the same way. A secret shorter than four characters is not masked, because masking it would rewrite unrelated text throughout the run history. In [the request a run keeps](nodes/http.md#what-a-run-keeps-of-a-request), credentials are also hidden by where they are, secret or not.

## Selecting an Environment for a Run

The canvas toolbar carries an environment selector. Its first option is **No environment**; below it are all the environments in the current workspace. Pick one before clicking **Run**. The selected environment is the one whose variables and secret overrides apply to the run. **Environment settings**, at the bottom of the list, opens the Environments page; **Back to** *workflow name*, at the top of that page, returns to the workflow you last had open.

When the selector reads **No environment**, the workflow resolves no `{{env.*}}` and no environment-scoped secret. The environment you pick is remembered on this machine and preselected for new workflows.

## Before a run: missing variables and secrets

A run resolves `{{env.*}}` from its environment and `{{secrets.*}}` through the scope chain before the first request goes out. In the app and over MCP, when either has no usable value, APIWeave refuses the run and sends nothing. The refusal appears in the **Missing environment variables and secrets** dialog: for the canvas's **Run** button, for a project's **Run** (listing what each of its workflows lacks), and for a run an agent asked for over MCP. An agent cannot add a secret or read its value, so the dialog is how you see what its run could not use.

What counts as missing:

- **`{{env.NAME}}`**: no environment in the run's chain, including the ones it extends, defines `NAME`, or the value it defines is `null`. An empty string is a value and is sent as written.
- **`{{secrets.NAME}}`**: no scope in the chain holds `NAME`, or the value in the scope that wins is blank.

The check covers every `{{env.*}}` and `{{secrets.*}}` in the workflow and in every workflow its Call workflow nodes reach, because a sub-run uses the caller's environment and secrets. `{{variables.*}}`, `{{prev.*}}` and `{{data.*}}` are not checked: they resolve while the run proceeds.

A worked example. A workflow sends `GET {{env.BASE_URL}}/orders` with the header `Authorization: Bearer {{secrets.API_TOKEN}}`. `BASE_URL` is set in **Staging**, and `API_TOKEN` is not stored in any scope. Clicking **Run** opens the dialog; the **Secrets** card lists `{{secrets.API_TOKEN}}`, marked **Not set**, and names the step that reads it. Click **Add secret**, enter the value in the form titled **Save API_TOKEN in the workspace**, and submit. The dialog checks again, closes when nothing is left, and shows the message "Every value is set — run it again." Run the workflow.

![The Missing environment variables and secrets dialog naming the unset secret and the step that reads it](https://apiweave.app/media/screens/secrets-missing-inputs.webp)

Each card has its own action:

- **Environment variables**: the card's button reads **Open environments** when the run has no environment, and **Edit “\<name\>”** when it has one. It opens the Environments page, or that environment's editor, where you add the variable.
- **Secrets**: each row has **Add secret** for a key with no value, or **Set value** for one whose value is blank. The form saves it in the workspace, or in the environment that already holds the blank value.

The CLI makes its own check before it sends anything: `apiweave run` exits `2` and names each missing `{{env.NAME}}` or `{{secrets.NAME}}`, with the flag that supplies it. See [Secrets](../guides/ci.md#secrets).

## Swagger Doc URL

Each environment can pin an OpenAPI or Swagger document URL. The URL is a convenience for the **Import** flow on the canvas: when this environment is active, **Refresh from OpenAPI spec** in the canvas toolbar re-fetches the document and updates the available endpoint templates.

Set the URL during environment creation or edit it later. The URL must be reachable from the APIWeave main process, and the OpenAPI or Swagger import guide covers which document formats are accepted (see [Import OpenAPI, HAR, cURL and WSDL](import.md) for the full importer behavior and reachability rules).

## Troubleshooting

- **If a run stops with the Missing environment variables and secrets dialog and lists an environment variable**, the selected environment does not define that key, or defines it as `null`. Use **Open environments** or **Edit “\<name\>”** in the dialog, add the variable, and run again.
- **If a run stops with the Missing environment variables and secrets dialog and lists a secret**, no scope in the chain declares that key, or the value that wins is blank. Click **Add secret** or **Set value** on its row, or add it on the **Secrets** page as a workspace secret, or in the environment's editor with **Import variables…** and **Secret** on.
- **If an inherited variable does not reach the run**, check the chain in the environment editor: only rows under **Inherited variables** are in the inherited set, and a name you also define locally overrides the inherited value.
- **If a base environment is missing from the picker**, it is either this environment itself or an environment whose own chain leads back here. Both would form a cycle and are excluded on purpose.
- **If Delete is disabled on an environment**, it is the workspace default. Click the star on another environment's row to make it the default, then delete this one.
- **If a secret you stored is not on the Secrets page**, it is environment-scoped. Open the environment's editor and click **Manage** in its **Secrets** section.
- **If APIWeave says your stored secrets cannot be decrypted at startup**, `keyfile.json` is missing or the operating system keychain that seals it will not open it. Restore `keyfile.json` from the same backup as the database, or unlock the keychain. Secrets do not move to another machine: there, choose to delete them and re-enter them through the write flow.

## Related

- [Concepts](../getting-started/concepts.md)
- [Variables and Extractors](variables-and-extractors.md)
- [Placeholders Reference](../reference/placeholders.md)
- [Import OpenAPI, HAR, cURL and WSDL](import.md)
- [Git Workflows](../guides/git-workflows.md)
- [Projects](projects.md)
