// The packages the headless CLI leaves as plain requires in node_modules
// instead of bundling them into dist/cli/apiweave.cjs:
//
// - better-sqlite3: a native addon, loaded through its own binding.
// - playwright-core: resolves its driver files and browser registry from its
//   package directory at runtime.
// - zod: v4 ships ESM-first with crypto/WASM pieces that break under CJS
//   bundling.
//
// Everything else the runner imports is pure JS and is bundled. The same list
// is published as the package's dependencies by build-cli-package.mjs, so the
// tarball cannot omit a module the bundle still requires.
module.exports = ["better-sqlite3", "playwright-core", "zod"]
