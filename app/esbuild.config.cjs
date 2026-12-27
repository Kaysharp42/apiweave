const esbuild = require("esbuild")
const fs = require("node:fs")
const path = require("node:path")

// The migration runner reads *.sql from `__dirname/migrations` at runtime (see
// core/db/migrations.ts#defaultMigrationsPath). esbuild only bundles JS, so copy
// the SQL next to the bundled main.cjs - `__dirname` is dist/desktop there (and in
// the packaged app), and electron-builder's `files: dist/desktop/**` ships them.
function copyMigrations(outDir = "desktop") {
  const src = path.join(__dirname, "core", "db", "migrations")
  const dest = path.join(__dirname, "dist", outDir, "migrations")
  // Windows file locking: try to remove, but if locked just overwrite contents
  if (fs.existsSync(dest)) {
    try {
      fs.rmSync(dest, { recursive: true, force: true })
    } catch {
      // Directory locked — overwrite files in place instead
      console.log("[copyMigrations] build dir locked, overwriting in place")
    }
  }
  fs.cpSync(src, dest, { recursive: true, force: true })
}

// BrowserWindow's `icon` option is read at runtime (see electron/main.ts) so the
// taskbar/dock icon is correct even in dev and on Linux, where the packaged
// executable's embedded icon resource doesn't cover it. The tray reads its own
// 16px mark from here too; `tray@2x.png` is the retina representation Electron
// pairs with it by file name. Ship them next to main.cjs the same way
// migrations are shipped above.
const WINDOW_ART = ["icon.png", "tray.png", "tray@2x.png"]

function copyWindowArt() {
  for (const name of WINDOW_ART) {
    const src = path.join(__dirname, "build", name)
    const dest = path.join(__dirname, "dist", "desktop", name)
    try {
      fs.copyFileSync(src, dest)
    } catch {
      // Windows file locking: dest may be held open by a running dev instance.
      console.log(`[copyWindowArt] ${name} dest locked, skipping copy`)
    }
  }
}

const { dependencies } = require("./package.json")

// Every build is a development build that keeps its data in this checkout (see
// electron/dev_profile.ts) unless `--release` asks for the one users install.
const devProfile = process.argv.includes("--release") ? null : path.join(__dirname, ".dev-profile")

const common = {
  bundle: true,
  tsconfig: "tsconfig.desktop.json",
  // `dependencies` is exactly what the desktop bundles leave as a plain
  // require: electron-builder copies those packages, and only those, into
  // app.asar. Everything else main, preload and the PTY host import is bundled
  // here, and the renderer is bundled by Vite, so their libraries belong in
  // devDependencies — listing one in `dependencies` ships it a second time.
  // Why each runtime dependency cannot be bundled:
  // - better-sqlite3, node-pty: native addons. node-pty also requires its
  //   binding through a computed string (`prebuilds/${platform}-${arch}/pty.node`)
  //   and on Windows resolves a worker script from `__dirname`, neither of which
  //   survives bundling (see build.asarUnpack in package.json).
  // - zod: v4 ships ESM-first with crypto/WASM deps that break under cjs bundling.
  // - libsodium-wrappers: prebuilt WASM.
  // - electron-updater: runs as the plain CommonJS package electron-builder
  //   expects, sharing the one hoisted builder-util-runtime that wrote
  //   latest.yml at build time.
  // - playwright-core: resolves its own injected scripts, driver files and
  //   browser registry relative to its package directory at runtime. It loads
  //   unchanged from inside app.asar and under plain Node (the CLI).
  external: ["electron", ...Object.keys(dependencies)],
  // jsonc-parser's `main` is a UMD build whose factory requires its own
  // `./impl/*` files at runtime, which esbuild cannot follow: the bundle then
  // throws "Cannot find module './impl/format'" on launch. Its ESM build
  // imports them statically and bundles whole.
  alias: { "jsonc-parser": "jsonc-parser/lib/esm/main.js" },
  format: "cjs",
  // A lazy `await import("pkg")` of an external package becomes a `require`,
  // the loader a CommonJS bundle and app.asar are known to work with, instead
  // of a real ESM import() resolved by Node's or Electron's ESM loader.
  supported: { "dynamic-import": false },
  logLevel: "info",
  platform: "node",
  sourcemap: true,
  target: "node20",
}

// The headless runner (`apiweave run`, core/cli) runs under plain Node in CI,
// where there is no Electron: the plugin fails the build if anything on its
// import graph reaches for it. Built on its own with `--cli` so `npm run cli`
// does not rebuild the desktop bundles.
const noElectron = {
  name: "no-electron",
  setup(build) {
    build.onResolve({ filter: /^electron$/ }, (args) => ({
      errors: [{ text: `plain-Node bundles must not import electron (imported by ${args.importer})` }],
    }))
  },
}

// The database worker runs from app.asar.unpacked, where better-sqlite3 is the
// only package it can reach. Any other import would stop the packaged app from
// starting, and work everywhere else, so the plugin fails the build on one.
const onlyBetterSqlite = {
  name: "only-better-sqlite3",
  setup(build) {
    const others = Object.keys(dependencies).filter((name) => name !== "better-sqlite3")
    build.onResolve({ filter: new RegExp(`^(${others.join("|")})(/|$)`) }, (args) => ({
      errors: [{ text: `the database worker cannot load ${args.path} once packaged (imported by ${args.importer})` }],
    }))
  },
}

// The git worker is also loaded from app.asar.unpacked, with no node_modules
// beside it, so it bundles everything it imports. It does pure work on trees:
// reaching Electron, SQLite or a repository would make it a second owner of the
// data, so the plugin fails the build on any of them.
const pureWorker = {
  name: "pure-worker",
  setup(build) {
    build.onResolve({ filter: /^(electron|better-sqlite3)$|(^|\/)(repositories|db)(\/|$)/ }, (args) => ({
      errors: [{ text: `the git worker must not import ${args.path} (imported by ${args.importer})` }],
    }))
  },
}

const buildDesktop = () => Promise.all([
  esbuild.build({
    ...common,
    external: [],
    plugins: [pureWorker],
    entryPoints: ["core/git/tree_worker.ts"],
    outfile: "dist/desktop/git-worker.cjs",
  }),
  esbuild.build({
    ...common,
    entryPoints: ["core/db/startup_worker.ts"],
    outfile: "dist/desktop/database-worker.cjs",
    plugins: [onlyBetterSqlite],
  }),
  esbuild.build({
    ...common,
    entryPoints: ["electron/main.ts"],
    define: { __DEV_PROFILE__: JSON.stringify(devProfile) },
    outfile: "dist/desktop/main.cjs",
  }),
  esbuild.build({
    ...common,
    entryPoints: ["electron/preload.ts"],
    outfile: "dist/desktop/preload.cjs",
  }),
  // The PTY host runs as an Electron utilityProcess, forked by
  // electron/agent_process_manager.ts from `__dirname` next to main.cjs. A
  // third entry point rather than a lazy import inside main: the whole point of
  // the utility process is that node-pty's native addon is loaded in a process
  // that can crash without taking main or a renderer with it.
  esbuild.build({
    ...common,
    entryPoints: ["electron/pty_host.ts"],
    outfile: "dist/desktop/pty-host.cjs",
  }),
  // The script worker runs one user script on a worker thread, resolved by
  // core/runner/script_sandbox.ts from `__dirname` next to main.cjs, so a
  // script that spins until its deadline cannot stall main (see
  // build.asarUnpack in package.json: it is loaded from app.asar.unpacked).
  esbuild.build({
    ...common,
    entryPoints: ["core/runner/script_worker.ts"],
    outfile: "dist/desktop/script-worker.cjs",
  }),
  // The Playwright Firefox install host: an Electron utilityProcess forked by
  // electron/browser_installer.ts from `__dirname` next to main.cjs, and its
  // worker-thread downloader entry (see electron/browser_install_host.ts).
  esbuild.build({
    ...common,
    entryPoints: ["electron/browser_install_host.ts"],
    outfile: "dist/desktop/browser-install-host.cjs",
  }),
  // The stdio MCP launcher an agent runs with `node`. Main copies it out of
  // app.asar into the user-data folder, where no node_modules sit beside it,
  // so it bundles every dependency and must not reach for electron.
  esbuild.build({
    ...common,
    external: [],
    plugins: [noElectron],
    sourcemap: false,
    entryPoints: ["core/mcp/launcher/bin.ts"],
    outfile: "dist/desktop/apiweave-mcp.cjs",
  }),
]).then(() => copyMigrations()).then(copyWindowArt)

// The CLI leaves only the packages it cannot bundle (see the file's reasons)
// as plain requires; every other dependency is bundled into the one file. That
// same list is what build-cli-package.mjs publishes, so an installed tarball
// carries exactly the modules the bundle still reaches for.
const cli = {
  ...common,
  external: require("./scripts/cli-runtime-dependencies.cjs"),
  plugins: [noElectron],
  logLevel: "warning",
  // What went into the files, for the NOTICES of the published package.
  metafile: true,
}
const buildCli = () =>
  Promise.all([
    esbuild.build({
      ...cli,
      banner: { js: "#!/usr/bin/env node" },
      entryPoints: ["core/cli/bin.ts"],
      outfile: "dist/cli/apiweave.cjs",
    }),
    esbuild.build({ ...cli, entryPoints: ["core/runner/script_worker.ts"], outfile: "dist/cli/script-worker.cjs" }),
  ]).then((results) => {
    fs.writeFileSync(path.join(__dirname, "dist", "cli", "metafile.json"), JSON.stringify(results.map((result) => result.metafile)))
    copyMigrations("cli")
  })

;(process.argv.includes("--cli") ? buildCli() : buildDesktop())
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
