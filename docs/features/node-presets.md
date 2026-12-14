# Node Presets

*A named, saved library of reusable node configurations — a standard auth header block, a house assertion set, a Call workflow step you use everywhere. Save one from any node on the canvas and add it to any workflow in the same workspace.*

## Prerequisites

- [Node Reference](nodes/README.md) for the node types a preset can hold.
- [Concepts](../getting-started/concepts.md) for the workspace vocabulary.
- A workspace with at least one workflow. Presets are workspace-scoped, so the app needs to know which workspace you are in before the library appears.

## Table of Contents

- [What a Preset Is](#what-a-preset-is)
- [Saving a Preset](#saving-a-preset)
- [Using a Preset](#using-a-preset)
- [Renaming and Deleting](#renaming-and-deleting)
- [What a Preset Stores](#what-a-preset-stores)
- [Presets, Imported Groups, and Copy/Paste](#presets-imported-groups-and-copypaste)
- [Secrets in a Preset](#secrets-in-a-preset)
- [Presets Travel with the Workspace Repository](#presets-travel-with-the-workspace-repository)
- [Presets Over MCP](#presets-over-mcp)
- [Troubleshooting](#troubleshooting)

## What a Preset Is

A preset is a node configuration saved under a name you choose, stored in the same local SQLite database as your workflows and scoped to one workspace. Every workflow in that workspace sees the same library. When the workspace is tracked in git, each preset is also a file in the workspace repository, so the library travels with the workspace to every machine that syncs it — see [Presets Travel with the Workspace Repository](#presets-travel-with-the-workspace-repository).

These node types can become a preset, because they carry configuration worth naming:

| Node type | Typical preset |
| --- | --- |
| HTTP request | A configured auth header block, a standard `POST /login` call |
| SSE stream | A subscription with the events it expects and the assertions that check them |
| WebSocket | A connect-and-send exchange with its reply check |
| gRPC call | A unary method call with its message |
| Browser step | A click or text check you repeat across flows |
| Assertion | The house rule set: `status == 200` plus a body-shape check |
| Delay | A standard pacing delay for a rate-limited API |
| Merge | A merge strategy you reuse across fan-out flows |
| Call workflow | A shared "Authenticate" sub-workflow call with its variable mapping |

**Start** and **End** cannot be presets. They carry no config, so there is nothing about them to name and reuse. A **Note** or a **Frame** is canvas-only and has no preset action either.

## Saving a Preset

1. Configure a node on the canvas until it works — run it if you want to be sure.
2. Click the `⋯` button in that node's header.
3. Choose **Save as preset**.
4. Name it. The prompt starts from the node's current label, so pressing Enter accepts something reasonable.

```text
[ HTTP request: POST /login ]  ⋯ ▸ Save as preset  ▸  "Standard auth headers"
```

The preset appears immediately in the **Saved presets** section of the Add nodes panel — you do not need to reopen the workflow.

![Save as preset on a node, the preset appearing under Saved presets, then dropping into another workflow](https://apiweave.app/media/docs/presets-save-as-preset.webp)

## Using a Preset

1. Open the **Add nodes** panel (the plus button at the bottom-right of the canvas).
2. Expand **Saved presets**. The section lists every preset in the workspace, ordered by name, each labelled with its node type and — for HTTP presets — its method badge.
3. Drag the preset onto the canvas, or click its row to add it without dragging.

Either action creates a normal node carrying the preset's configuration and the preset's name as its label. From that moment the node is independent: editing it does not change the preset, and editing the preset does not change nodes already dropped. A preset is a starting point, not a live link.

## Renaming and Deleting

Both live on the preset's row in the palette, and appear on hover or keyboard focus:

| Affordance | What it does |
| --- | --- |
| Pencil | Turns the row into an input. **Enter** saves, **Escape** cancels, and clicking away cancels. |
| Trash | Deletes the preset from the workspace. Nodes already dropped from it are untouched. |

Clicking away cancels rather than saves on purpose: the palette is a popover that closes on any outside click, so saving on blur would write a rename while the panel was tearing down.

The built-in palette sections — **HTTP requests**, **Streaming**, **gRPC**, **Browser**, **Control flow**, **Validation**, **Annotations** and **Layout** — have no pencil or trash; they are not presets and cannot be edited or removed. **Saved presets** is the section whose rows you can rename and delete. Sections added by an OpenAPI or HAR/cURL import carry their own title, last only for the session, and have no pencil or trash either.

## What a Preset Stores

A preset row holds a `presetId`, the `workspaceId` that owns it, the `name`, the `nodeType`, the node `config`, a revision counter, and created/updated timestamps. Nothing else — a preset has no position, no edges, and no run history. In the workspace repository the same preset is one file, `presets/<slug>--<id>.json`, holding the id, name, node type and sanitized config; the revision counter and timestamps stay on this machine.

The config is canonicalised on write and validated against the node type it claims. Two consequences worth knowing:

- A preset promoted from an older node whose `headers` were stored as a single string is accepted and stored in the current key/value shape, rather than rejected.
- Changing a preset's `nodeType` to one its config does not fit is rejected with a validation error, so a preset can never hold a config its node type cannot load.

## Presets, Imported Groups, and Copy/Paste

Three things in APIWeave look similar and are not:

| | Lives where | Survives a restart | Scope |
| --- | --- | --- | --- |
| **Preset** | SQLite, and the workspace's git repository when the workspace is tracked | Yes | The whole workspace, and every machine that syncs it |
| **Swagger-imported group** | React state in the open window | No | The current session |
| **Copy/paste of a node** | Browser `sessionStorage` | No | The current session |

Use copy/paste to move a node inside a flow you are editing now. Use a preset when the configuration is a convention you want next week too.

## Secrets in a Preset

A preset stores exactly what the node had. That means:

- **`{{secrets.NAME}}` references stay references.** They resolve at run time through the [scope chain](environments-and-secrets.md#the-scope-chain), the same as in any node, so a preset shared across workflows keeps working against each workflow's selected environment.
- **A literal token typed into a header is stored literally**, in the same database file as the workflow that carried it. A preset is inside the same trust boundary as a workflow node — no better, no worse. If you would not paste a token into a node, do not paste it into a node you then save as a preset. Put it in a secret and reference it. In a tracked workspace the repository copy is sanitized: the literal becomes `<SECRET>`, so it is never pushed, and another machine receives the placeholder rather than the value.

## Presets Travel with the Workspace Repository

A tracked workspace is also a tree of JSON files, and its presets are part of that tree: one file per preset at `presets/<slug>--<id>.json`, beside `projects/`, `workflows/` and `environments/`. The file holds the preset's id, name, node type and sanitized config; the id is the identity and the slug is cosmetic. The layout is described in [Keep Tests in a Git Repository](../guides/git-workflows.md#repository-layout).

That makes the library part of the workspace rather than of the machine:

- When you connect a remote, another computer that opens or syncs the workspace receives the same presets, under the same ids.
- A rename, edit or deletion made here reaches the other machine on the next sync. Deleting a preset removes its file, so a copy that syncs afterwards deletes it there too.
- Presets merge like the rest of the workspace. Edits to different presets combine, and a preset both machines changed differently waits under **Node presets** in the merge view for a decision.
- A workspace that is not tracked in git keeps its presets in the local database only. Tracking it later commits the library it holds at that point.
- A `.aweproject` bundle is not a way to move the library: the bundle carries one project's workflows and environments, not the workspace's presets. Sync the workspace repository instead.

## Presets Over MCP

A local agent connected through the [MCP bridge](mcp-integration.md) can manage the library with four tools:

| Tool | What it does |
| --- | --- |
| `nodePresets_list` | List the workspace's presets |
| `nodePresets_create` | Save a new preset from a name, node type, and config |
| `nodePresets_update` | Rename a preset or replace its config |
| `nodePresets_delete` | Delete a preset |

One limitation matters. Every MCP read passes through the same blanket redaction that protects workflow reads, so `nodePresets_list` returns each preset's name, node type, and identifiers, but reports `<SECRET>` for its request body, withholds sensitive header values, and redacts a URL only when it actually carries credentials. An agent can therefore catalogue the library, create presets from configuration it wrote itself, and tidy names — but it cannot faithfully re-emit an existing preset's config into a workflow, because it never sees the literal values. Adding a preset to a canvas remains a desktop action.

## Troubleshooting

- **If the Saved presets section is missing**, either the workspace has no presets yet or the app has not resolved a workspace for the canvas. Save one preset from a node's `⋯` menu; the section appears as soon as the library is non-empty.
- **If Save as preset is absent from a node's menu**, the node is a Start or End node. Those carry no config and cannot be saved.
- **If a rename appears to do nothing**, you clicked away instead of pressing Enter. Clicking outside the input cancels; press Enter to commit.
- **If a dropped preset's run is refused with the Missing environment variables and secrets dialog**, the preset kept the `{{secrets.NAME}}` reference but the newly selected environment does not declare that key. Add the secret to the environment or workspace scope through the write flow described in [Environments and Secrets](environments-and-secrets.md).
- **If `nodePresets_update` returns a validation error**, the config does not match the node type — most often a `nodeType` change that strands the existing config. Send the matching config in the same call.
- **If a preset arrives on another machine with `<SECRET>` in a header or body**, the preset held a literal credential, which a repository withholds. Replace the placeholder with a `{{secrets.NAME}}` reference and set the secret on that machine. See [Secrets in a Preset](#secrets-in-a-preset).
- **If a preset is missing on another machine**, the workspace there is not synced through git, or the preset has not been committed and pushed yet. Presets are written into the workspace repository, so sync the workspace on both machines; see [Presets Travel with the Workspace Repository](#presets-travel-with-the-workspace-repository).

## Related

- [Node Reference](nodes/README.md)
- [Environments and Secrets](environments-and-secrets.md)
- [MCP Integration](mcp-integration.md)
- [Projects](projects.md)
