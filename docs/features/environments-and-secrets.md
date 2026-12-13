# Environments and Secrets

*How APIWeave scopes environments and secrets on your local machine. Covers the encrypted secret store, the metadata-only display, and the scope chain that resolves `{{secrets.NAME}}`.*

## Prerequisites

- [Concepts](../getting-started/concepts.md), especially the Environment and Secret definitions.
- A working APIWeave desktop app. See [Installation](../getting-started/installation.md) if you have not set it up yet.

## What Is an Environment

An environment is a named bundle of variables on your local machine. Every environment lives in the SQLite database under your user data directory. A run uses the environment you select for that workflow. The canvas toolbar's environment selector doubles as a per-machine convenience: the environment you last picked there is remembered on this machine and preselected for new workflows. The effective environment is the one whose variables feed `{{env.*}}` and whose secret store wins the scope chain for `{{secrets.*}}`.

Each environment holds four things:

- **Name and description** for display in the selector and manager.
- **Variables**, a flat key/value map that resolves into `{{env.NAME}}` placeholders at run time.
- **An optional base environment** it inherits plain variables from. See [Environment Inheritance](#environment-inheritance).
- **An optional Swagger or OpenAPI URL** used by the importer when this environment is active.

## Creating an Environment

1. Open **Settings** in the sidebar; it opens on the **Environments** page.
2. Click **New environment**.
3. Fill in a name and optional description.
4. Optionally pick a **Base environment** to inherit plain variables from. The picker lists the other environments in the workspace; see [Environment Inheritance](#environment-inheritance).
5. Add one or more variables in the key/value editor (one row per variable, key and value fields).
6. Optionally paste a Swagger or OpenAPI document URL in the **Swagger doc URL** field. See [Swagger and OpenAPI Import](swagger-import.md) for the importer behavior.
7. Save. The environment appears in the selector and is available to runs.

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

## Environment Variables

Variables are plain key/value strings or numbers. They are stored in the environment document and resolved at run time in the order described in [Placeholders Reference](../reference/placeholders.md#environment-variables).

Common patterns:

- **Base URLs** for the host under test, such as `BASE_URL` and `AUTH_URL`.
- **Versioning constants** such as `API_VERSION=v2` referenced as `{{env.API_VERSION}}`.
- **Timeouts and limits** for non-secret knobs you want to vary per stage.
- **Feature flags** you want to toggle between environments without editing the canvas.

Variables are not encrypted. They are suitable for non-sensitive configuration. Anything that should stay secret belongs in a secret, not a variable.

### Import and export variables

When editing an environment, **Import variables…** reads a file and shows what
it would change before anything is written. It accepts:

- **A .env file**: `KEY=value` lines, with an optional `export` prefix (`export KEY=value`),
  `#` comments (on their own line, or after an unquoted value), and single,
  double or backtick quotes. Quoted values may span several lines; inside
  double quotes `\n`, `\r`, `\t`, `\"` and `\\` are escapes. When a key
  appears twice, the last value wins. The CLI's `--env-file` and
  `--secrets-file` read dotenv files with the same rules.
- **A flat JSON object**, such as `{ "BASE_URL": "https://api.test", "PORT": 8080 }`.
  Numbers and booleans become text and `null` becomes an empty value. A nested
  object or array is refused with the key that holds it, because a variable is
  one text value: flatten the file first.
- **A Postman environment export** (`*.postman_environment.json`). Disabled
  entries are skipped.

Names are imported as a placeholder can reference them: every character other
than a letter, digit or underscore becomes `_`, and a name starting with a
digit gets a leading `_` (`api-key` → `api_key`, `1st` → `_1st`). The preview
shows the final name. This is the same renaming the Postman collection import
applies, so a collection and its environment agree. When two keys end up with
the same name, the last one wins.

Each row is marked **New**, **Changed**, **Unchanged** or, for a secret this
environment already stores, **Replaces secret**. Existing values are kept
unless you turn on **Overwrite existing values**.

Each key can be imported as a plain variable or as a secret. Keys that look
like credentials (`API_KEY`, `DB_PASSWORD`, `CLIENT_SECRET`, `*_TOKEN`, and so
on), values that look like bearer tokens, JWTs or live API keys, and Postman
entries of type `secret` start as secrets. A secret's value is not shown in the
preview. On import it is sealed into this environment's secret store
(`{{secrets.KEY}}`), never written as a plain variable, and never shown again.
Secrets are stored at once; imported plain variables are added to the form, so
click **Save changes** to keep them.

**Export .env** downloads the environment's plain variables as a `.env` file
that imports back unchanged. Secrets are never exported. A key that is not a
valid `.env` name (letters, digits, `_`, `.` and `-`, not starting with a digit)
is left out with a comment saying so.

## Environment Inheritance

Ten environments that share 90% of their variables do not need ten copies of those variables. An environment can extend a **base environment** in the same workspace and define only what differs.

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

Set it from the environment editor's **Base environment** picker. The editor then shows the inherited variables above your own, muted and read-only, each labelled with the environment it came from, and marks any that your environment overrides — so the effective set is visible without running anything.

Two things to know:

- **Plain variables only.** Secrets are not inherited. `{{secrets.NAME}}` still resolves through the fixed `environment > workspace` chain described in [The Scope Chain](#the-scope-chain), which inheritance does not touch. An environment that extends another does not gain access to its base's secrets.
- **Loops are refused.** An environment cannot extend itself, cannot extend an environment outside its workspace, and cannot extend one whose own chain leads back to it. The picker hides those choices and the write is rejected with a validation error if something tries anyway. Chains are followed at most 8 levels deep.

## Secrets

A secret is a sensitive value you do not want stored in plain workflow configuration, like an API key, a client secret, or a signing token. Secrets are write-only at every layer. The plain value is submitted through a Libsodium sealed box against the install's public key; the sealed ciphertext is stored verbatim in the local store and opened at run time with the key derived from the per-install keyfile. It is never returned through any read path.

### Secret Scopes

Secrets live at one of two scopes:

| Scope | Visible to |
|-------|------------|
| `workspace` | Any workflow in the workspace on this machine |
| `environment` | Workflows that select the environment |

The scope of a secret is fixed at creation time. The same secret cannot move between scopes; delete and recreate if you need a different scope.

### The Scope Chain

`{{secrets.NAME}}` resolves through a fixed chain, with the first scope that declares the key winning:

1. The selected environment's secret store.
2. The workspace secret store.

The chain is fixed and lives entirely on your machine. There are no other scopes. The chain is read-only: once a secret is written it can be deleted or overwritten through the write flow, but never read back.

### Metadata-Only Display

The **Secrets** page shows metadata only: the list and detail views display the secret name, scope, key id (the install keypair's scope label), and created and updated timestamps. The plaintext value, the ciphertext, and the private key never appear in the UI.

A read API that returns the plaintext is not part of the surface. Treat any tool that claims to return a plaintext value as a security bug.

### Libsodium Write-Only Ingress

The renderer encrypts the new value against the install's public key with a Libsodium sealed box before the write request leaves. The main process never accepts a plaintext secret value on a write path, and the UI does not offer a paste field. The write flow is the only path to add a secret.

```text
1. UI fetches the install's public key.
2. UI encrypts the value with a sealed box.
3. UI sends the ciphertext to the main process over IPC.
4. Main process stores the sealed ciphertext verbatim. No plaintext reaches it.
```

After the write, the UI clears the in-memory value state, the modal closes, and the metadata list updates. At run time, the main process opens the sealed box with the key derived from the per-install keyfile and substitutes the plaintext into the request field, header, or body. The masking layer scrubs the plaintext before the result is written to the database, so the run history holds the request shape with the secret replaced by a `<SECRET>` placeholder. That covers every place the value can surface: the request URL, the response headers and body (an API that echoes your `Authorization` header back), extracted variables, and error and assertion messages, plus the value's URL-encoded and JSON-escaped forms and a `Basic` credential built from it. A secret shorter than four characters is not masked, because masking it would rewrite unrelated text throughout the run history.

## Selecting an Environment for a Run

The canvas toolbar carries an environment selector. The selector lists every environment in the local database. Pick one before clicking **Run**. The selected environment is the one whose variables and secret overrides apply to the run.

## Before a run: missing variables and secrets

A run resolves `{{env.*}}` from its environment and `{{secrets.*}}` through the scope chain before the first request goes out. In the app and over MCP, when either has no usable value, APIWeave refuses the run and sends nothing. The refusal appears in the **Missing environment variables and secrets** dialog: for the canvas's **Run** button, for a project's **Run** (listing what each of its workflows lacks), and for a run an agent asked for over MCP. An agent cannot add a secret or read its value, so the dialog is how you see what its run could not use.

What counts as missing:

- **`{{env.NAME}}`**: no environment in the run's chain, including the ones it extends, defines `NAME`, or the value it defines is `null`. An empty string is a value and is sent as written.
- **`{{secrets.NAME}}`**: no scope in the chain holds `NAME`, or the value in the scope that wins is blank.

The check covers every `{{env.*}}` and `{{secrets.*}}` in the workflow and in every workflow its Call workflow nodes reach, because a sub-run uses the caller's environment and secrets. `{{variables.*}}`, `{{prev.*}}` and `{{data.*}}` are not checked: they resolve while the run proceeds.

A worked example. A workflow sends `GET {{env.BASE_URL}}/orders` with the header `Authorization: Bearer {{secrets.API_TOKEN}}`. `BASE_URL` is set in **Staging**, and `API_TOKEN` is not stored in any scope. Clicking **Run** opens the dialog; the **Secrets** card lists `{{secrets.API_TOKEN}}`, marked **Not set**, and names the step that reads it. Click **Add secret**, enter the value in the form titled **Save API_TOKEN in the workspace**, and submit. The dialog checks again, closes when nothing is left, and shows the message "Every value is set — run it again." Run the workflow.

Each card has its own action:

- **Environment variables**: the card's button reads **Open environments** when the run has no environment, and **Edit “<name>”** when it has one. It opens the Environments page, or that environment's editor, where you add the variable.
- **Secrets**: each row has **Add secret** for a key with no value, or **Set value** for one whose value is blank. The form saves it in the workspace, or in the environment that already holds the blank value.

The CLI makes its own check before it sends anything: `apiweave run` exits `2` and names each missing secret. See [Secrets](../guides/ci.md#secrets).

## Deleting Environments

Deleting an environment is immediate: the environment row is removed and the name leaves the selector. Deleting the environment marked as your default on this machine is refused — pick a different default first.

To delete an environment:

1. Open the **Environments** page.
2. Find the environment you want to remove.
3. Click **Delete**.

Workflows that still have the deleted environment selected fall back to this machine's default environment on their next run. The environment's own secrets are deleted with it; workspace secrets are untouched.

## Swagger doc URL

Each environment can pin an OpenAPI or Swagger document URL. The URL is a convenience for the **Import** flow on the canvas: when this environment is active, **Refresh** in the canvas toolbar re-fetches the document and updates the available endpoint templates.

Set the URL during environment creation or edit it later. The URL must be reachable from the APIWeave main process, and the OpenAPI or Swagger import guide covers which document formats are accepted (see [Swagger and OpenAPI Import](swagger-import.md) for the full importer behavior and reachability rules).

## Troubleshooting

- **If a run stops with the Missing environment variables and secrets dialog and lists an environment variable**, the selected environment does not define that key, or defines it as `null`. Use **Open environments** or **Edit “<name>”** in the dialog, add the variable, and run again.
- **If a run stops with the Missing environment variables and secrets dialog and lists a secret**, no scope in the chain declares that key, or the value that wins is blank. Click **Add secret** or **Set value** on its row, or open **Secrets** for the selected environment and the workspace store (in that order), and add the key through the Libsodium write flow.
- **If an inherited variable does not reach the run**, check the chain in the environment editor: only variables shown in the muted **Inherited variables** rows are in the effective set, and a name you also define locally is overridden by your own value.
- **If a base environment is missing from the picker**, it is either this environment itself or an environment whose own chain leads back here. Both would form a cycle and are excluded on purpose.
- **If APIWeave says your stored secrets cannot be decrypted at startup**, `keyfile.json` is missing or the operating system keychain that seals it will not open it. Restore `keyfile.json` from the same backup as the database, or unlock the keychain. Secrets do not move to another machine: there, choose to delete them and re-enter them through the write flow.

## Related

- [Concepts](../getting-started/concepts.md)
- [Variables and Extractors](variables-and-extractors.md)
- [Placeholders Reference](../reference/placeholders.md)
- [Swagger and OpenAPI Import](swagger-import.md)
- [Projects](projects.md)
