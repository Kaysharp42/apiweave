<div align="center">

# APIWeave

**API tests you can see. Built by you or your coding agent.**

Build, run and debug end-to-end workflows on a visual canvas.
<br />
Open source. Local-first. No account required.

[![Latest release](https://img.shields.io/github/v/release/Kaysharp42/apiweave?label=release)](https://github.com/Kaysharp42/apiweave/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**[Download APIWeave](https://apiweave.app/download)** · [Documentation](https://apiweave.app/docs) · [Watch the tour](https://apiweave.app/tour)

Windows · macOS · Linux

</div>

[![Watch the APIWeave intro: build and run API and browser tests on a visual canvas](https://apiweave.app/media/posters/promo.webp)](https://apiweave.app/media/video/promo.mp4)

**[Watch the 64-second intro →](https://apiweave.app/media/video/promo.mp4)**

## Test the whole journey

Sign in. Create a cart. Pay. Read the order back. **APIWeave connects those requests into a repeatable test**, passing values between steps and checking what comes back. See every request, response and assertion on the same canvas.

- **Build visually.** Connect requests, assertions and branches. Extract a token or ID once and use it downstream.
- **Let your agent do the work.** Claude Code, Codex, OpenCode, Cursor and other MCP clients can build workflows, run tests and investigate failures.
- **Test the browser and the API together.** Record clicks and typing as nodes beside your requests, with screenshots and checks for what the page shows.
- **Find the failing step.** Inspect run history, a per-node waterfall and assertion results. Fix the problem and rerun the failed branch.
- **Keep control of your tests.** Run locally, store secrets encrypted on your machine and sync workflows through a Git repository you own.
- **Run the same workflows in CI.** The headless CLI produces JUnit and HTML reports, with data-driven runs and load thresholds.

REST · GraphQL · gRPC · WebSocket · SSE · SOAP · JSON-RPC

## Your agent builds. You see what runs.

Connect your coding agent through the local MCP bridge, then ask:

> Use APIWeave to test the checkout flow end to end.

The agent can build the graph, run it, inspect the evidence and fix the tests. Open it beside the canvas in the agent dock, or work from your existing editor or terminal.

![Claude Code in the agent dock correcting an assertion and rerunning the workflow to four passing nodes](https://apiweave.app/media/docs/agents-e2e-dock.webp)

*Real app recording against a local demo. Parts are sped up.*

**[Connect your agent →](https://apiweave.app/docs/features/mcp-integration)**

## From your first request to your pipeline

1. **[Download the app](https://apiweave.app/download).** Install and open it. No server or database to set up.
2. **[Build your first workflow](https://apiweave.app/docs/getting-started/first-workflow).** Start with a request and an assertion, or bring your existing tests.
3. **[Run it in CI](https://apiweave.app/docs/guides/ci).** Keep the same workflows from your desktop to your pipeline.

Already have API definitions or collections? Import **OpenAPI, Postman, HAR, cURL or WSDL** instead of starting over.

## Explore the docs

All setup instructions, walkthroughs and reference material live at **[apiweave.app/docs](https://apiweave.app/docs)**.

[Browser recording](https://apiweave.app/docs/features/browser-steps) · [Import and migration](https://apiweave.app/docs/features/import) · [Git sync](https://apiweave.app/docs/guides/git-workflows) · [CLI and CI](https://apiweave.app/docs/guides/ci)

---

**Help shape APIWeave.** [Report a bug or request a feature](https://github.com/Kaysharp42/apiweave/issues) · [Contribute](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

[MIT licensed](LICENSE).
