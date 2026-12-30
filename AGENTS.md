# APIWeave

APIWeave is a local-first Electron desktop app for building, running and testing API workflows visually. Electron's main process runs the workflow executor, the IPC handler registry, the SQLite store and the local MCP bridge; the renderer is a ReactFlow canvas. There is no backend, worker or database server. [docs/reference/architecture.md](docs/reference/architecture.md) covers the moving parts.

## Never touch the installed app

The user runs a released APIWeave on this same computer, with real data. Development happens only in this checkout's own profile, `app/.dev-profile/`: database, keyfile, settings, logs and MCP files. Git ignores it, and it is deleted with the worktree.

| To | Do |
| --- | --- |
| Run the app | `npm run dev` from `app/`, or `scripts/start` |
| Test a packaged app | `npm run build`, then run it from `app/release/` |
| Start with an empty database, or fix "user_version is newer" after changing branch | Quit the development app and delete this checkout's `app/.dev-profile/` |
| Test MCP tools | Turn on the MCP server in the development app's Settings and use the URL and token shown there |

Never:

- **Open, copy, migrate, edit or delete the installed app's data folder**: `%APPDATA%\APIWeave`, `~/Library/Application Support/APIWeave` or `~/.config/APIWeave`. Copying its database into a development profile is not safe either: the copy keeps its Git remotes and syncs to them.
- **Use the `apiweave` MCP server already configured in your client to test a change.** It is the installed app, and its tools edit the user's real workflows.
- **Connect a development build to a Git remote the user really uses.** It can push a format the released app cannot read. Use a throwaway repository.
- **Run or install the output of `npm run build:release`**, except through `node scripts/smoke-packaged.mjs`, which uses a throwaway profile. It is the real app and opens the real data.
- **Stop, update or uninstall the installed app**, or kill processes by the name `APIWeave`. Stop only the process you started.
- **Bypass `app/electron/dev_profile.ts`**, or share one profile between checkouts: a branch with a newer schema stops the others from starting.

## Engineering preferences

- Do not preserve backward compatibility. Remove obsolete paths instead of adding compatibility layers, fallbacks, or migrations.
- Choose the simplest implementation that fully meets the current requirements. Avoid speculative abstractions, configuration, and indirection.
- Grow the system in layers. Start from the smallest version that works end to end, and add each new capability on top of a product that already works. Never trade a working product for unfinished complexity.
- Keep components modular and concerns clearly separated.
- Prefer established, well-maintained libraries when they reduce overall complexity or improve reliability. Do not reimplement common functionality without a clear reason.
- Lean on the dependencies already in the project before writing your own implementation or adding packages. Do not assume a library lacks a capability without checking its documentation and types.
- Make architectural decisions for the long term. Do not accept a stopgap that only works for now and is meant to be replaced later.

## Area guides

Each area's rules sit beside its code. Read the guide before changing the files it covers, if your tool hasn't loaded it already.

| Changing | Read |
| --- | --- |
| Anything in `app/src/` | [app/src/AGENTS.md](app/src/AGENTS.md) |
| How the UI looks | also [DESIGN.md](DESIGN.md), and the relevant sections of [app/DESIGN_SYSTEM.md](app/DESIGN_SYSTEM.md) |
| Product direction or copy | [PRODUCT.md](PRODUCT.md) |
| Main process, preload, PTY host, packaging, native dependencies | [app/electron/AGENTS.md](app/electron/AGENTS.md) |
| Embedded agents: `app/core/agents/`, `app/core/services/agent_service.ts`, `app/shared/agents/`, the agent dock | [app/core/agents/AGENTS.md](app/core/agents/AGENTS.md) |
| MCP bridge, launcher, or connecting external agents | [app/core/mcp/AGENTS.md](app/core/mcp/AGENTS.md) |

## Boundaries

- **One process owns the data.** Do not add a second process that opens SQLite or calls a service.
- **SQLite goes through `app/core/repositories/`.** Raw `better-sqlite3` queries belong only there and in `app/core/db/`.
- **The web interface (`app/core/web/`) serves the renderer, the router and the privileged calls over loopback HTTP.** A signed-in browser is trusted like the window and does everything it does, so don't hide a feature there. Every request passes the Host check and, on Linux, the check of the user at the other end, and every call and the socket the session and Origin checks. Never put the session in a cookie: other ports of the name would receive it. The desktop app's address is new at each start, so keep what the page remembers through `pageStorage`, with its key in `shared/constants/pageMemory.ts`, never in `localStorage`. Use `isWebInterface()` only for what belongs to a window or a browser tab itself. A program that embeds the interface may lack a feature (`HostFeature`): hide it with `offers()`, which decides only what the page shows, so the host must also refuse the call.
- **New operations go in `app/core/ipc/handlers/<domain>.ts`**, registered in `handlers/index.ts`. The renderer and the MCP bridge share that router, so a local agent can reach any handler that `app/core/mcp/tools.ts` publishes.
- **Anything a local agent must never invoke stays off the router**: spawning a process, installing an update, editing another app's files. See `app/electron/AGENTS.md`.
- **Secrets never leave through exports or reads.** `.aweproject` bundles and read APIs carry references only: no values, ciphertext, private keys or tokens.
- **The CLI is plain Node.** `apiweave run` (`app/core/cli/`, built to `dist/cli/apiweave.cjs`) imports exported files into in-memory SQLite and runs them with the app's own import services, `RunScheduler`, `ProjectRunner` and reporters. Its build fails if anything it imports reaches `electron`, so repositories, services and the runner stay Electron-free. Secrets come from environment variables through the scheduler's `resolveSecret`. Exit codes are a contract: 0 passed, 1 a test failed, 2 usage or config error.
- **One exported type per file**, named after the type, in `app/src/types/` or `app/shared/types/`, and re-exported from `index.ts`. A `Props` interface used by one component can stay beside it, unexported.

## Tests and checks

Write few tests: usually one for each behaviour added or bug fixed, the one that fails if the change breaks. Extend an existing test file where you can. Skip trivial code, wording and styling, and variations that would fail for the same reason.

Run only what the change affects, from `app/`:

```bash
npx vitest run <path>                    # While editing: the test file you are working on
npm run test:changed                     # Before committing: tests affected by uncommitted changes
npm run typecheck
npm run lint
npm run audit:types
npx fallow audit --changed-since origin/main --gate new-only  # Before a push: the audit CI runs
```

- Don't run the full suite (`npm test`) after a step or before a PR. CI runs it on every PR and push to `main`. Run it locally only when asked, or to reproduce a CI failure that a single file doesn't.
- To cover commits too, name the branch this one is stacked on: `npm run test:changed -- <parent branch>`, or `origin/main`.
- `test:changed` follows imports. A test that reaches your code through a file read from disk, a spawned process or a built bundle is not selected, so run it by path. A change to `package.json` or the Vitest/Vite config selects every test: run the relevant files by path instead.
- Run each check once. Repeat it only if code it covers has changed since, or to confirm a timing-dependent fix.
- Run `npm run build:app` only when bundling, entry points or dependencies changed, and `npm run build` only when packaging changed. `npm run build` packages a development app into `app/release/`; `npm run build:release` makes the installers users get.

`npm run dev` launches the app with no renderer HTTP server; restart it after source changes.

## Commits

Commit each phase once those checks pass, staging only that phase's changes. Use conventional commits: `feat(scope):`, `fix(scope):`, `refactor(scope):`, `docs(scope):`. Never stage local notes, scratch files or anything under `docs/.scratch/`.

## Finding code

`graphify-out/` holds a knowledge graph of this repo. For questions about how code connects, start with `graphify query "<question>"`, `graphify path "<A>" "<B>"` or `graphify explain "<concept>"`. For one symbol, `graphify def`, `callers` and `tests` print `file:line`. Use grep when you already know the name. Uncommitted changes in `graphify-out/` are normal. After changing code, run `graphify update .` (local, no API cost).
