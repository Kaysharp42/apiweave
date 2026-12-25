# Concepts

*Short definitions of every term you will see in the APIWeave docs. Read this once before any feature guide, then come back to it as a glossary.*

## Prerequisites

- [Installation](installation.md) if you have not set up APIWeave yet.

## Table of Contents

- [Workflow](#workflow)
- [Node](#node)
- [Node Preset](#node-preset)
- [Base environment](#base-environment)
- [Edge](#edge)
- [Project](#project)
- [Workspace](#workspace)
- [Environment](#environment)
- [Secret](#secret)
- [Run](#run)
- [Variable](#variable)
- [Extractor](#extractor)

## Workflow

A workflow is a graph of connected nodes that you build on the canvas. Workflows start with a Start node, run through the nodes you added, and end at one or more End nodes. A new workflow is created already connected Start → End. A run selects exactly one environment; that environment is the source of the variables and the scope of the secret lookup.

```text
[ Start ] -> [ HTTP request ] -> [ Assertion ] -> [ End ]
```

## Node

A node is a single-purpose step inside a workflow. Each node type does one job: call an API, listen to a Server-Sent Events stream, assert a value, wait, merge parallel branches, run another workflow, or mark a flow boundary. You drag nodes from the palette onto the canvas and configure them in their own panel or modal.

APIWeave ships eleven node types: **HTTP request**, **SSE stream**, **WebSocket**, **gRPC call**, **Browser step**, **Assertion**, **Delay**, **Merge**, **Call workflow**, **Start**, and **End**. Notes and frames annotate the canvas but do not run.

## Node Preset

A node preset is a node's configuration saved under a name and reusable across every workflow in the workspace — a standard auth header block, a house assertion set. Presets live in the local database, so they survive a restart, unlike copy/paste (session-only) and Swagger-imported palette groups (window-only). In a workspace tracked in git, presets are written to the repository too, so they travel with it to every machine that syncs it. See [Node Presets](../features/node-presets.md).

## Base environment

An environment can extend a **base environment** in the same workspace, inheriting its plain variables and overriding only the ones that differ (`base → staging → staging-eu`). Secrets are never inherited; they keep resolving through the fixed `environment > workspace` scope chain. In a workspace tracked in git, the link to the base environment is written to the repository with the environment. See [Environment Inheritance](../features/environments-and-secrets.md#environment-inheritance).

## Edge

An edge is the connection between two nodes that defines the order of execution. Edges go from an output handle of one node to an input handle of another. Without edges, the runner does not know which node comes next. Nodes with two output handles (such as Assertion, with `pass` and `fail`) use different edges to split the path.

## Project

A project is a named, ordered list of workflows plus a per-workflow `continueOnFail` flag. Projects replace the older collection concept. Each project carries a `workflowOrder`, a per-row `continueOnFail` flag, and a color tag for the sidebar. Projects export as `.aweproject` bundles, which carry references only (no secret values, no private keys). **Run project** on the project page runs every enabled workflow in that order against one environment, stopping at a failed workflow whose `continueOnFail` is false.

```text
Project: "Checkout API"
  1. Auth        (workflow)  continueOnFail: true
  2. Add to cart (workflow)  continueOnFail: true
  3. Pay         (workflow)  continueOnFail: false
```

## Workspace

A workspace is the container for your workflows, environments, projects, and node presets on this machine. A personal workspace is created for you automatically, and you can create more, or open one from a git repository (the workspace switcher's **Open from git…**). Workspaces are local structures — no account is required to use them. A workspace can be tracked in a local git repository, one commit per change (**Settings → Workspace → Version history (git)**), and connected to a remote that other computers sync with; the sidebar footer shows where it stands. When both sides changed, non-overlapping edits merge, and a field both changed differently waits for a decision in the merge view, where each conflict keeps one copy or takes a value you type. Connecting a repository that holds the same workspace but no shared history — after tracking was stopped and started again, say — merges the two copies the same way instead of refusing them — see [Keep Tests in a Git Repository](../guides/git-workflows.md). A tracked workspace has **branches**, each with its own workflows, projects, environments and runs; the workspace button above the sidebar list switches between them. See [Choose and switch branches](../guides/git-workflows.md#choose-and-switch-branches).

## Environment

An environment is a named bundle of variables that you select before a run. The selected environment feeds `{{env.*}}` placeholders and is the narrowest scope the runner checks for `{{secrets.*}}`. Each environment can optionally pin a Swagger or OpenAPI document URL for the importer. The environment last picked in the canvas toolbar is remembered per machine as the one preselected for new workflows.

```text
Environment: "Staging"
  variables:
    BASE_URL    = https://api.staging.example.com
    API_VERSION = v1
```

## Secret

A secret is a sensitive value (API key, client secret, signing token) that you do not want stored in plain workflow configuration. Secrets live at one of two scopes: **workspace** or **environment**. The metadata-only display shows name, scope, key id, and last update time — never the value or ciphertext. The `{{secrets.NAME}}` placeholder resolves through a scope chain: the selected environment wins, then the workspace secret store. Secret values stay on this machine and are never exported.

New secret values are submitted through a Libsodium sealed box encrypted against the install's public key. The main process never accepts a plaintext secret value on a write path, and no UI, IPC handler, or MCP tool can read a stored value back.

```text
{{secrets.API_KEY}}       # resolved from the selected env, then the workspace store
{{secrets.CLIENT_SECRET}} # same scope chain, no plaintext on the wire
```

## Run

A run is a single execution of a workflow. A workflow run uses exactly one environment: the one you select for that workflow. A project run runs each enabled workflow of a project in order, every one against the same environment, and each of those is an ordinary run. The run captures the status of every node, the variables and responses produced, the timing, and any errors. The runner writes the run to the database and the UI subscribes to a progress event stream over IPC. A finished run can be [watched as a video](../features/runs.md#watch-a-run). Run history is bounded; [Settings › Storage](../features/app-tour.md#storage-settings) sets how much is kept.

```text
Run  run_4f9c  workflow "Login flow"  env: Staging
  nodes: 5 / 5  passed
  duration: 1.2s
```

## Variable

A variable is a named value you can drop into any field of a request, header, or body. APIWeave resolves variables before the request goes out, using five namespaces plus dynamic functions.

| Namespace     | Example                       | Source                                                       |
| ------------- | ----------------------------- | ------------------------------------------------------------ |
| `variables.*` | `{{variables.token}}`         | workflow variable (manual or extracted)                      |
| `env.*`       | `{{env.BASE_URL}}`            | the selected environment                                     |
| `prev.*`      | `{{prev.response.body.field}}`| previous node result (`prev[0]` after a merge)               |
| `secrets.*`   | `{{secrets.API_KEY}}`         | the scope chain (env > workspace)                             |
| `data.*`      | `{{data.user}}`               | the current row of a data-driven run                          |

Dynamic functions are also available: `{{uuid()}}`, `{{randomString(12)}}`, `{{timestamp()}}`, and similar helpers.

In the app, before a run starts, APIWeave checks each `{{env.*}}` and `{{secrets.*}}` the workflow reads, in the workflow and the workflows its Call workflow nodes reach. A value that is not set stops the run before anything is sent and opens the **Missing environment variables and secrets** dialog. See [Before a run: missing variables and secrets](../features/environments-and-secrets.md#before-a-run-missing-variables-and-secrets).

## Extractor

An extractor is a rule on an HTTP request node that pulls a value out of the response and stores it in a workflow variable. You give it a name and a dot path such as `response.body.token`; after the node runs, the value is available as `{{variables.name}}` in any later node. Extractors are how you chain requests, pass tokens between steps, and feed data into assertions.

## Troubleshooting

- **If a run stops before anything is sent with the Missing environment variables and secrets dialog**, an `{{env.*}}` key the workflow reads is not defined in the selected environment or is `null`, or a `{{secrets.*}}` key has no value or an empty one. Use **Open environments** or **Edit “<name>”** to add the environment variable, or **Add secret**/**Set value** to save the secret, then run again.
- **If a workflow variable or a `prev.*` value comes back as plain text**, the value was not set earlier in the run. Confirm the extractor that should write it and that the node reading it comes after that extractor. These namespaces resolve at run time and leave the reference as literal text.
- **If a workflow is missing from the canvas**, it was deleted or lives in a different project. Use the sidebar to navigate to the right project.
- **If a node never runs**, the canvas has no edge from an upstream node into it. Drag a connection from the previous node's output handle to this node's input handle.

## Related

- [Installation](installation.md)
- [Tour of the App](../features/app-tour.md)
- [Node Reference](../features/nodes/README.md)
- [Projects](../features/projects.md)
- [Environments and Secrets](../features/environments-and-secrets.md)
- [Placeholders Reference](../reference/placeholders.md)
