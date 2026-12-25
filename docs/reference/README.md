# Reference

*Lookup pages for the moving parts of APIWeave: architecture, node editor internals, placeholder syntax, dynamic functions, environment variables, releases, compatibility, known limitations, and the typed IPC surface. Use these docs to find a name, a default, or a channel, not to learn a workflow.*

## Prerequisites

None. Reference docs assume you already know what you are looking for. If you are new, start at the [Documentation Hub](../README.md).

## Architecture

- [Architecture](architecture.md): the components (renderer, Electron main process, IPC handler registry, repositories, runner, MCP bridge, embedded SQLite), and how a workflow run moves through them.
- [Node Editor Internals](node-editor.md): how the node editor's dialog is layered, how Previous/Next pick their targets, and the rendering rules that keep a step from flashing.

## Placeholders and Functions

- [Placeholders](placeholders.md): the five placeholder namespaces (`{{variables}}`, `{{env}}`, `{{prev}}`, `{{secrets}}`, `{{data}}`, function calls) and the order the runner resolves them in.
- [Dynamic Functions](dynamic-functions.md): the public functions you can call inside a placeholder (`uuid`, `randomString`, `timestamp`, `randomEmail`, and others), with signatures and examples.

## Configuration

- [Environment Variables](environment-variables.md): every variable the app reads, grouped by feature, with defaults and what each one controls.

## Releasing

- [Releases and the Update Channel](release-and-updates.md): how a published release reaches installed clients, how to rehearse the update path before users run it, and the two levers for pulling a bad release back.

## Compatibility

- [Run Bundle](run-bundle.md): the file `apiweave run --bundle` writes for other programs to read, field by field.
- [Compatibility and Deprecation Policy](compatibility.md): what 1.x keeps stable for MCP tools, workspace repositories, `.aweproject` bundles and the CLI, and how deprecations work.

## Limitations

- [Known Limitations](known-limitations.md): the platform floors, signing and update paths, git sync boundaries, import limits and execution model of the 1.0 line.

## IPC Surface

- [IPC API](api.md): the typed IPC handler registry the renderer and the local MCP bridge call.

## When to Use These Docs

Reference docs are for lookup, not how-to. If you want to build a workflow, run a project, or wire up the local MCP bridge, use the feature guides in `../features/` instead. Reach for this index when you have a specific name, default, or channel in mind and need to confirm its shape.

## Related

- [Documentation Hub](../README.md)
- [Concepts](../getting-started/concepts.md)
