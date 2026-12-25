# Features

*Detailed feature documentation for APIWeave. The pages in this category follow a natural user journey: build workflows on the canvas and pass data between steps, configure the environment and the project that groups the workflows, learn the window that holds them and how work moves between workspaces, then integrate with local tooling through embedded coding agents, the MCP bridge, and OpenAPI or Swagger import.*

## Prerequisites

- [Concepts](../getting-started/concepts.md) for the vocabulary of projects, workflows, variables, environments, secrets, and runs used throughout the feature guides.

## Learning

The in-app guide to the rest of the product, readable offline and independent of any workflow.

- [In-App Tutorials](tutorials.md): open the bundled library, search lessons, track completion, and follow along while you build.

## The app

These pages cover the window that holds everything else: the sidebar and its footer, tabs and the canvas, the right panel, the command palette, the settings pages, what a workspace is and how work moves between workspaces.

- [Tour of the App](app-tour.md): a map of the window — the sidebar and its row menus, tabs, the canvas area, the right panel, the status bar, Home with no workflow open, first-launch setup and What's new, ordering the sidebar lists, every command palette command, the full keyboard shortcut table, and every Settings page, including **Canvas**, **Background**, **Storage** and **About**.
- [Appearance and Themes](appearance.md): the eight themes, the gallery on Settings › Appearance and the sidebar footer's theme menu, what Follow system does, where the choice is stored, and why canvas status colours keep their meaning in every theme.
- [Web Interface](web-interface.md): use APIWeave in your browser on this computer. Covers turning it on, the address and its port, what differs from the desktop window, and how access is limited.
- [Workspaces](workspaces.md): what a workspace holds, the switcher and its branches, creating one, opening one from git, and moving or copying workflows, projects, environments and secrets between workspaces.

## Execution

These guides cover the canvas itself, the data that flows between steps on a run, and the tools for running and debugging it.

- [The Canvas](canvas.md): build, edit, and run workflows on the canvas. Covers the toolbar and its **More actions** menu, the Add nodes and quick-add palettes, connections, the node menu and per-kind editor tabs, the JSON editor, version history, minimap and canvas settings.
- [Node Reference](nodes/README.md): every node kind, grouped as the Add nodes palette groups them. Covers HTTP with GraphQL, JSON-RPC and SOAP bodies and WSDL import, SSE, WebSocket, gRPC (unary and server streaming), browser steps, assertion sources and snapshots, control flow, the Call workflow node with For each, and Note and Frame.
- [Browser Steps](browser-steps.md): drive a web page in a real browser as part of a workflow — recording, fixing one step, the thirteen actions, locators, secrets, the one-browser-per-run rule and the evidence every step leaves.
- [Variables and Extractors](variables-and-extractors.md): pass data between steps with the five placeholder namespaces, pull values from responses with extractors written as dot paths, RFC 9535 JSONPath or XPath, and manage workflow-level variables.
- [Scripting](scripting.md): pre-request and post-response JavaScript on an HTTP request node, run in a sandbox, to sign requests, transform values into variables and write custom tests.
- [Runs and Run History](runs.md): run and cancel a workflow, read the **Runs** tab and its run view, watch a run as a video, rerun only the steps that failed, export a run as a JUnit or HTML report, and manage the run history kept on this machine.
- [Load Runs](load-runs.md): run a workflow many times in parallel and report per-step latency percentiles, throughput and threshold gates, in the app or with `apiweave run --concurrency`.
- [Data-Driven Runs](data-driven-runs.md): run a workflow once per row of a CSV or JSON file, in the app or with `apiweave run --iteration-data`, reading each row as `{{data.<column>}}`.
- [Node Presets](node-presets.md): save a node's configuration under a name and drag it into any workflow in the workspace. Covers saving, renaming, deleting, and what a preset does and does not carry.
- [Visualization and Debugging](visualization-and-debugging.md): run timeline/waterfall, variable provenance tracing, masked-secret resolution confidence, and camera-follow during runs — read-only debugging views over existing run and dataflow data.

## Configuration

These pages cover the per-environment values a workflow reads at run time, the project that groups workflows, and the secret store that holds the values `{{secrets.NAME}}` resolves to.

- [Environments and Secrets](environments-and-secrets.md): local environments, environment inheritance for shared variables, the encrypted secret store, and the metadata-only display.
- [Network](network.md): configure a proxy, trusted certificate authorities and client certificates in **Settings › Network**. Check which settings apply to each protocol.
- [Projects](projects.md): ordered groups of workflows. Covers project lifecycle, project runs and their video, `.aweproject` export and import, and the references-only behavior of the bundle.

## Integration

These guides cover how APIWeave works with other tools on your machine: the coding agents it launches, the MCP server any local agent can drive it through, and upstream API definitions.

- [Coding Agents](coding-agents.md): launch an installed agent CLI (Claude Code, Codex CLI, Gemini CLI, OpenCode and others) beside the canvas, already connected to the MCP server and briefed on the workflow. Covers Settings → Agents, the dock, busy and idle status, Resume, external terminals, and keeping APIWeave running in the tray.
- [MCP Integration](mcp-integration.md): drive APIWeave from AI agents through the Model Context Protocol. Covers the local loopback HTTP bridge, the per-install bearer token (regenerable from Settings), and setup recipes for five major agents. See also [Giving the agent a map of your code](mcp-integration.md#giving-the-agent-a-map-of-your-code) for graphify-based code maps.
- [Import OpenAPI, HAR, cURL and WSDL](import.md): turn a spec, a browser capture or a copied command into request templates and workflows, with the environment-linked OpenAPI refresh and the **Check the API** warning.

## Related

- [Documentation Hub](../README.md)
- [Concepts](../getting-started/concepts.md)
