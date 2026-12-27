# Main process, preload and packaging

## Privileged operations stay off the router

The MCP bridge serves the IPC router to local agents. Anything an agent must never invoke is registered on `PrivilegedCalls` (`core/host/privileged_calls.ts`) and exposed through its own preload world. It serves the window, behind the trusted-sender check, and the tabs of a signed-in browser. With no route from the bridge, safety does not depend on someone remembering to leave a tool off the whitelist.

`__APIWEAVE_IPC__` is the router channel. Every other world in `preload.ts` is privileged:

| World | Covers |
| --- | --- |
| `__APIWEAVE_DESKTOP__` | Window theme, close/quit handshake, tray, open at login |
| `__APIWEAVE_MCP__` | The bridge's own enable, disable and token; agent-run approvals; agent connections |
| `__APIWEAVE_UPDATES__` | Check, download, install |
| `__APIWEAVE_AGENTS__` | Agent roster, folders, launching, session I/O |
| `__APIWEAVE_OAUTH__` | OAuth sign-in for HTTP nodes |
| `__APIWEAVE_NETWORK__` | Proxy and certificate settings |
| `__APIWEAVE_STORAGE__` | How long history, backups and logs are kept, and purging them |
| `__APIWEAVE_WEB__` | Turning the web interface on and off, and signing a browser in |
| `__APIWEAVE_BROWSER__` | Browser settings and recording, which opens windows and sees typing |
| `__APIWEAVE_GIT__` | Version history, remotes, branches, account sign-in, repository creation |

Any other new operation goes through the handler registry, not a new privileged call.

The bridges are built once, in `core/ipc/bridges.ts`, for preload and for the browser's stand-in (`src/utils/webBridge.ts`), so a method added there works in both. Only `window:applyChrome`, the close handshake and the terminal's `MessagePort` are the window's alone.

Use `calls.handleFrom` when the answer, its events or a dialog belong to whoever asked: it passes the `InterfaceClient`, the window or one tab. A recording belongs to the client that started it (`core/host/recording_holder.ts`), or two open canvases would both insert its steps.

Events every interface needs go through `publishToClients` in `main.ts`, which reaches the window and signed-in browsers. Never send one with `mainWindow.webContents.send`: a browser would miss it.

## The interface without the desktop window

`core/host/` runs the web interface with Node.js alone (`start_host.ts`), and `main.ts` builds on the same `create_core.ts`. Nothing there may import Electron; a test bundles it and fails on the import.

- What every host has is registered in `create_core.ts`, and version history also by `start_host.ts`. What needs coding agents, updates, git accounts or the desktop itself is registered by `main.ts`. `core/host/__tests__/start_host.test.ts` lists every call of the Node host: a new one there is a decision that every host gets it.
- A host is asked about the files a run sends (`core/host/run_files_rule.ts`). The desktop keeps its own question and remembered answers.

## Development builds

What to run and what never to touch: the root [AGENTS.md](../../AGENTS.md#never-touch-the-installed-app).

Every bundle is a development build unless esbuild got `--release` (`npm run build:app:release`, which CI uses), so forgetting the flag can never open the installed app's data. `dev_profile.ts` puts all of a development build's storage in `app/.dev-profile/`. Ask `isDevBuild()`, not `app.isPackaged`, before reading or writing anything the installed app shares: login items, other programs' configuration, default ports, updates. `scripts/smoke-packaged.mjs` fails on a development build, so one is never published.

## PTY host

- `pty_host.ts` is a `utilityProcess` that owns every embedded agent's PTY and nothing else. `agent_process_manager.ts` forks it lazily. A native crash takes down only that process, and sessions survive a renderer reload.
- Terminal output reaches the renderer over a `MessagePort`, not through main, so throughput never depends on main's event loop. The port cannot cross `contextBridge`, so preload re-posts it with `window.postMessage`. For a browser tab, main holds the port and passes the output over the socket (`agent_output_streams.ts`).
- A port goes to exactly one holder. Render one terminal per session in each interface, never two. The window and a tab can show the same session: the host sends output to every port, and the PTY takes the size of the terminal last focused.
- Session status, resuming and briefings: [../core/agents/AGENTS.md](../core/agents/AGENTS.md).

## Native dependencies

- Native addons must be N-API, and nothing rebuilds them for Electron: `build.npmRebuild` stays `false`. A V8-ABI addon would make electron-builder rebuild every native dependency, and node-pty answers a rebuild by deleting its own prebuilds and demanding a C++ toolchain.
- better-sqlite3 ships N-API prebuilds. node-pty 1.1.0 ships them for Windows and macOS only, so on Linux `npm install` compiles it once with node-gyp, which needs `make`, `python3` and a C++ compiler. That is still N-API and is not an Electron rebuild.
- Anything with a native binary, or a worker resolved from `__dirname`, belongs in `build.asarUnpack`. Left inside `app.asar`, an addon fails at runtime, and node-pty's Windows conout worker hangs forever instead of throwing.

## Window chrome

`NATIVE_CONTROLS_HEIGHT` in `window_chrome.ts` must equal `--aw-top-row` in the renderer.

## Playwright Firefox install

- **Playwright Firefox installs run in a utility-process host whose worker thread replaces Playwright's forked downloader**: `app/electron/browser_install_host.ts` (built to `dist/desktop/browser-install-host.cjs`, forked by `BrowserInstaller`) runs `registry.installBrowsersForNpmInstall(["firefox"])` from `playwright-core/lib/coreBundle`, whose internal export is guarded by a test; the runAsNode fuse is off, so Node mode cannot do it. The host owns `PLAYWRIGHT_BROWSERS_PATH`, temp variables and folder creation under `<userData>/browsers`; main cleans folders, reaches a proxy login through its loopback relay, and checks an existing or newly installed copy once through `launchBrowser` with a 60 s limit before reporting success. Only a complete copy (marker and executable) is launched, and the shared Playwright cache is never written.
