# APIWeave Documentation

*The entry point for every user-facing doc in APIWeave. The groups below are the reading order, from setting up to changing the code. Pick the path that matches your goal, then follow the links.*

## What APIWeave Is

APIWeave is a local-first desktop app. There is no server to run, no account to create, no deployment to plan. You download the installer, run it, and the app opens on your workspace's Home page: what ran recently and what is failing, with **New workflow**, **Start tutorial** (or **Continue tutorial**), **Open from git…**, and the shortcut hints. With no workflow tab open, the workflows route also opens Home, with the workflow list in the sidebar. Everything — workflows, environments, secrets, run history — lives on your machine in a single SQLite database under your user data directory.

Work is organized locally into **workspaces**: a personal workspace is created for you, and you can create more. No account is required, and everything stays on your computer.

Git sync is built in: a workspace can be tracked in git and kept in step with a remote you own, on GitHub, GitLab or any host — see [Keep Tests in a Git Repository](guides/git-workflows.md).

Click **Run** in the app, ask a local coding agent to run the workflow over MCP, or use [`apiweave run`](guides/ci.md) in CI.

If you have used an earlier web build of APIWeave, the things that changed are spelled out in the [changelog](../CHANGELOG.md). The short version: no login required, no hosted backend, no webhooks, no public ports.

## Prerequisites

None for this page. This is the navigation hub. If you have not installed APIWeave yet, start with [Installation](getting-started/installation.md).

## Table of Contents

- [Where Do I Start?](#where-do-i-start)
- [Getting Started](#getting-started)
- [Build](#build)
- [Browser Testing](#browser-testing)
- [Run and Debug](#run-and-debug)
- [AI Agents](#ai-agents)
- [Organize](#organize)
- [CI](#ci)
- [App](#app)
- [Reference](#reference)
- [Contributing](#contributing)
- [Category Indexes](#category-indexes)
- [What Goes Where](#what-goes-where)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Where Do I Start?

**I want to use APIWeave.** Install it, build the first workflow, then take the tour when you want to know where everything lives.

1. [Installation](getting-started/installation.md)
2. [Your First Workflow](getting-started/first-workflow.md)
3. [Tour of the App](features/app-tour.md)

**I want to build with a specific feature.** Jump to [Build](#build), [Browser Testing](#browser-testing) or [Run and Debug](#run-and-debug). Each page is self-contained, with worked examples and troubleshooting.

**Something is broken.** Start with the Troubleshooting section of the matching page. [Architecture](reference/architecture.md) is the right place when the failure spans the renderer and the main process.

## Getting Started

- [Installation](getting-started/installation.md): the installers, first launch, the update banner, uninstalling, and where your data lives.
- [Your First Workflow](getting-started/first-workflow.md): send a GET request and check the response status in five steps.
- [Tour of the App](features/app-tour.md): the sidebar, tabs, right panel, status bar, Home, command palette, keyboard shortcuts, and every Settings page.
- [Concepts](getting-started/concepts.md): the vocabulary the rest of the docs use, from workflow and node to extractor and secret.

## Build

- [The Canvas](features/canvas.md): the toolbar and its **More actions** menu, the Add nodes and quick-add palettes, connections, the node menu and editor, the JSON editor, version history, and saving.
- [Node Reference](features/nodes/README.md): every node kind, grouped as the palette groups them.
  - [HTTP Request](features/nodes/http.md)
  - [Assertion](features/nodes/assertion.md)
  - [Control Flow](features/nodes/control-flow.md)
  - [Streaming](features/nodes/streaming.md)
  - [gRPC](features/nodes/grpc.md)
  - [Browser Steps](features/browser-steps.md)
  - [Call Workflow](features/nodes/call-workflow.md)
  - [Note and Frame](features/nodes/note-and-frame.md)
- [Variables and Extractors](features/variables-and-extractors.md): pass data between steps with the five placeholder namespaces.
- [Environments and Secrets](features/environments-and-secrets.md): the Settings pages for environments, inheritance, and the encrypted secret store.
- [Scripting](features/scripting.md): sandboxed pre-request and post-response JavaScript on an HTTP request.
- [Node Presets](features/node-presets.md): save a node's configuration and reuse it across the workspace.

## Browser Testing

- [Browser Steps](features/browser-steps.md): record, run and fix steps that drive a real browser beside your API requests.

## Run and Debug

- [Runs and Run History](features/runs.md): run and cancel a workflow, read the **Runs** tab, [watch a run as a video](features/runs.md#watch-a-run), rerun failed branches, export a report, and manage the history kept on this machine.
- [Visualization and Debugging](features/visualization-and-debugging.md): the run waterfall, variable provenance, secret resolution confidence and the run camera.
- [Data-Driven Runs](features/data-driven-runs.md): run a workflow once per row of a CSV or JSON file.
- [Load Runs](features/load-runs.md): many parallel iterations with latency percentiles, throughput and thresholds.

## AI Agents

- [Coding Agents](features/coding-agents.md): launch an installed agent CLI beside the canvas, already connected to the MCP server and briefed on the workflow.
- [MCP Integration](features/mcp-integration.md): the local loopback HTTP bridge, its token, and the tools an agent can call.

## Organize

- [Workspaces](features/workspaces.md): the container for everything, the switcher and its branches, and moving work between workspaces.
- [Projects](features/projects.md): ordered groups of workflows, project runs, [the run video](features/projects.md#watch-a-project-run), and `.aweproject` bundles.
- [Import OpenAPI, HAR, cURL and WSDL](features/import.md): turn a spec, a capture or a command into request templates.
- [Migrate from Postman](guides/migrating-from-postman.md): import a Collection v2.1 and its environment into a new or an existing project.
- [Keep Tests in a Git Repository](guides/git-workflows.md): the workspace repository, remotes, merges and CI.
  - [Choose and switch branches](guides/git-workflows.md#choose-and-switch-branches)
  - [Review and merge a branch](guides/git-workflows.md#review-and-merge-a-branch)
  - [Follow your code](guides/git-workflows.md#follow-your-code)
  - [Format version 3 and older versions](guides/git-workflows.md#format-version-3-and-older-apiweave-versions)

## CI

- [Run Tests in CI](guides/ci.md): run exported workflows and projects headless with `apiweave run`, with exit codes and JUnit/HTML reports.

## App

- [First-launch setup](features/app-tour.md#first-launch-setup): the optional setup checklist, and What's new after an update.
- [Storage](features/app-tour.md#storage-settings): how long history is kept, and the space it takes.
- [Appearance and Themes](features/appearance.md): the eight themes, the gallery and the footer menu, and Follow system.
- [Network](features/network.md): configure a proxy and certificates, and check which protocols use them.
- [Web Interface](features/web-interface.md): use APIWeave in your browser at `apiweave.localhost`.
- [In-App Tutorials](features/tutorials.md): the bundled offline lesson library, search, progress and follow-along.

## Reference

- [Placeholders](reference/placeholders.md): the five namespaces, the scope chain, and the substitution order.
- [Dynamic Functions](reference/dynamic-functions.md): the functions callable inside a placeholder, with signatures and examples.
- [Environment Variables](reference/environment-variables.md): every variable the app reads or sets, with defaults.
- [Compatibility and Deprecation Policy](reference/compatibility.md): what 1.x keeps stable for agents, repositories, bundles and the CLI.
- [Run Bundle](reference/run-bundle.md): the file `apiweave run --bundle` writes for other programs to read.
- [Known Limitations](reference/known-limitations.md): platform floors, signing and update paths, git sync boundaries, import limits and the execution model.
- [Releases and the Update Channel](reference/release-and-updates.md): how a release reaches installed clients and how one is pulled back.

## Contributing

- [Architecture](reference/architecture.md): the renderer, main process, IPC registry, repositories, runner, MCP bridge and PTY host.
- [IPC API](reference/api.md): every handler on the typed registry and which ones the MCP bridge publishes.
- [Node Editor Internals](reference/node-editor.md): how the node editor is layered, how Previous and Next pick their targets, and the rendering rules that keep a step from flashing.

## Category Indexes

- [Getting Started index](getting-started/README.md)
- [Features index](features/README.md)
- [Reference index](reference/README.md)

## What Goes Where

- **Getting started** teaches the app: install, first run, the window, vocabulary.
- **Build**, **Browser testing**, **Run and Debug** and **AI Agents** show how to do one thing at a time, with worked examples.
- **Organize**, **CI** and **App** cover where work is kept, how it runs elsewhere, and the app's own settings.
- **Reference** is lookup: exact syntax, full lists, and surface-area maps.

If you have a goal ("I want to..."), start in a task group. If you have a question ("How does...?" or "Why does...?"), start in **Reference**. If you have not installed yet, start in **Getting Started**.

## Troubleshooting

- **If a link in this hub breaks**, the page has moved. Open the category index for that topic and pick the closest match by name.
- **If you cannot find a feature**, skim the [Features Index](features/README.md) before searching further.
- **If a behavior is unexpected**, the Troubleshooting section in the matching feature doc covers symptom-to-fix Q&A.
- **If a failure spans processes** (the renderer and the main process), read [Architecture](reference/architecture.md) to see which component owns the step that failed.

## Related

- [Project README](../README.md)
- [Changelog](../CHANGELOG.md)
- [Documentation Template](.template.md)
