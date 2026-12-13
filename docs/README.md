# APIWeave Documentation Hub

*The entry point for every user-facing doc in APIWeave. Pick the path that matches your goal below, then follow the category index for the docs in that area.*

## What APIWeave Looks Like

APIWeave is a local-first desktop app. There is no server to run, no account to create, no deployment to plan. You download the installer, run it, and the app opens straight into the canvas. Everything — workflows, environments, secrets, run history — lives on your machine in a single SQLite database under your user data directory.

Work is organized locally into **workspaces**: a personal workspace is created for you, and you can create more. No account is required, and everything stays on your computer.

Git sync is built in: a workspace can be tracked in git and kept in step with a remote you own, on GitHub, GitLab or any host — see [Keep Tests in a Git Repository](guides/git-workflows.md).

There is no SSO and no webhook. You run a workflow by clicking **Run** in the app, by having a local AI agent drive the app through the loopback MCP bridge, or from a CI pipeline with the headless [`apiweave run`](guides/ci.md) command. (Locally scheduled runs are on the roadmap.)

If you have used an earlier web build of APIWeave, the things that changed are spelled out in the [changelog](../CHANGELOG.md). The short version: no login required, no hosted backend, no webhooks, no public ports. The canvas, the variables, the environments, the projects, the secret store, and the MCP integration are all the same shape they were before.

## Prerequisites

None for this page. This is the navigation hub. If you have not installed APIWeave yet, the first path below starts with the install guide.

## Where Do I Start?

Three paths cover almost every reason a person opens these docs. Pick the one that matches your goal.

**I want to USE APIWeave (install, run, build a workflow).**

Start with installation, build your first workflow, then read the concepts glossary when a term is new.

1. [Installation](getting-started/installation.md): download the installer, run it, open the app.
2. [Your First Workflow](getting-started/first-workflow.md): build and run a workflow in five minutes.
3. [Concepts](getting-started/concepts.md): glossary of every term used in the rest of the docs (workflow, node, environment, secret, run).

**I want to BUILD with APIWeave (a specific feature).**

Jump straight to the feature guide. Each one is self-contained: concepts, prerequisites, worked examples, and troubleshooting for that feature.

- [The Canvas](features/canvas.md): the toolbar, Add nodes panel, connections, node editor, JSON editor, version history and saving.
- [Node Reference](features/nodes/README.md): every node kind, grouped as the palette groups them, with the page for its fields and behaviour.
- [Browser Steps](features/browser-steps.md): log in, click and check what a page shows in a real Chrome or Edge, one node per step, beside your API nodes.
- [Variables and Extractors](features/variables-and-extractors.md): the four placeholder namespaces and how to pull values from responses.
- [Scripting](features/scripting.md): sandboxed pre-request and post-response JavaScript for signing, transforming values and custom checks.
- [Load Runs](features/load-runs.md): many parallel iterations with latency percentiles and CI thresholds.
- [Data-Driven Runs](features/data-driven-runs.md): run a workflow once per row of a CSV or JSON file, in the app or in CI.
- [Node Presets](features/node-presets.md): save a node's configuration under a name and reuse it across the workspace.
- [Visualization and Debugging](features/visualization-and-debugging.md): the run timeline, variable provenance, secret resolution confidence, and camera-follow during runs.
- [Projects](features/projects.md): ordered groups of workflows and `.aweproject` export and import (references only).
- [Environments and Secrets](features/environments-and-secrets.md): local environments, inheritance from a base environment, the encrypted secret store, and the metadata-only display.
- [Network](features/network.md): proxy, private certificate authorities and client certificates for every request.
- [Coding Agents](features/coding-agents.md): launch an installed agent CLI beside the canvas, connected to the MCP bridge and briefed on the workflow.
- [MCP Integration](features/mcp-integration.md): the local loopback HTTP bridge for AI agents on the same machine.
- [Import OpenAPI, HAR, cURL and WSDL](features/import.md): turn a spec, a browser capture or a copied command into request templates and workflows.
- [Run Tests in CI](guides/ci.md): run exported workflows and projects headless with `apiweave run`, with exit codes and JUnit/HTML reports.
- [Migrate from Postman](guides/migrating-from-postman.md): import a Postman Collection v2.1 and its environment as a project, and what each part becomes.

**I'm having trouble (something broke or behaves wrong).**

Start with the Troubleshooting section of the relevant feature doc. Architecture is the right place when the failure spans processes.

1. The Troubleshooting section in the matching [feature guide](#features) below for symptom-to-fix Q&A.
2. [Architecture](reference/architecture.md): how the pieces fit together when a failure spans the renderer and the main process.

## Getting Started

Three docs that take a new user from zero to a working workflow. Read in order the first time, jump in by name after that.

- [Getting Started Index](getting-started/README.md)
- [Installation](getting-started/installation.md): download the installer, run it, open the app.
- [Your First Workflow](getting-started/first-workflow.md): build a five-step workflow against a public test endpoint.
- [Concepts](getting-started/concepts.md): short definitions for every term used in the rest of the docs.

## Features

The feature guides cover everything you can do with APIWeave. Each is a self-contained tutorial with worked examples and a troubleshooting section.

- [Features Index](features/README.md)
- [In-App Tutorials](features/tutorials.md): the bundled offline learning library, search, progress, and follow-along.
- [The Canvas](features/canvas.md): build, edit, and run workflows on the canvas.
- [Node Reference](features/nodes/README.md): every node kind and the fields it offers.
- [Browser Steps](features/browser-steps.md): drive a web page in a real browser as part of a workflow.
- [Variables and Extractors](features/variables-and-extractors.md): pass data between steps with the four placeholder namespaces.
- [Load Runs](features/load-runs.md): run one workflow many times at once, with latency percentiles, throughput and thresholds.
- [Node Presets](features/node-presets.md): a saved, workspace-wide library of reusable node configurations.
- [Visualization and Debugging](features/visualization-and-debugging.md): timeline, provenance, secret confidence, and the run camera.
- [Projects](features/projects.md): group workflows into ordered runs and export them as `.aweproject` bundles.
- [Environments and Secrets](features/environments-and-secrets.md): local environments, inheritance, the encrypted secret store, and the metadata-only display.
- [Coding Agents](features/coding-agents.md): run an agent CLI beside the canvas, with busy/idle status and Resume.
- [MCP Integration](features/mcp-integration.md): the loopback HTTP bridge for local AI agents.
- [Import OpenAPI, HAR, cURL and WSDL](features/import.md): import endpoints from a spec, a capture or a command.

## Guides

- [Run Tests in CI](guides/ci.md): the headless `apiweave run` command, secrets from CI variables, browser steps with their screenshot and ARIA snapshot evidence, load runs with thresholds, and GitHub Actions and GitLab CI jobs.
- [Keep Tests in a Git Repository](guides/git-workflows.md): the workspace repository layout, local version history, and running a repository in CI.

## Reference

The eight reference pages are lookup tables and tours, not tutorials. Use them when you need the exact syntax, the full list, or a map of the surface area.

- [Reference Index](reference/README.md)
- [Architecture](reference/architecture.md): how the components fit together and how a run moves through the system.
- [Placeholders](reference/placeholders.md): the four placeholder namespaces and the substitution order.
- [Dynamic Functions](reference/dynamic-functions.md): the functions callable inside placeholders.
- [Environment Variables](reference/environment-variables.md): every variable the app reads, with defaults.
- [IPC API](reference/api.md): the typed IPC handler registry the renderer and the local MCP bridge call.
- [Release and Updates](reference/release-and-updates.md): the update channel, policies, and rollout mechanics.
- [Compatibility and Deprecation Policy](reference/compatibility.md): what 1.x keeps stable for agents, repository files, bundles and the CLI.
- [Known Limitations](reference/known-limitations.md): platform floors, signing and update paths, git sync boundaries, import limits and the execution model.

## What Goes Where

A one-line guide for picking the right category when a question comes up.

- **Getting started**: install, first run, vocabulary. Read in order on day one.
- **Features**: how to do one specific thing. Self-contained tutorials with worked examples.
- **Reference**: lookup tables and tours. Exact syntax, full lists, surface-area maps.

If you have a goal ("I want to..."), start in **Features**. If you have a question ("How does...?" or "Why does...?"), start in **Reference**. If you have not installed yet, start in **Getting started**.

## Troubleshooting

- **If a link in this hub breaks**, the doc has moved. Open the category index for that topic and pick the closest match by name.
- **If you cannot find a feature**, the most likely place is `features/`. Skim the [Features Index](features/README.md) before searching further.
- **If a behavior is unexpected**, the Troubleshooting section in the matching feature doc covers symptom-to-fix Q&A.
- **If a failure spans processes** (the renderer and the main process), read [Architecture](reference/architecture.md) to see which component owns the step that failed.

## Related

- [Project README](../README.md)
- [Changelog](../CHANGELOG.md)
- [Documentation Template](.template.md)
