import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { build, type Plugin } from "esbuild"

// `app/`, where both test runners run: Vitest and Playwright agree on no other way to say so.
const APP = process.cwd()
const { dependencies } = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")) as { dependencies: Record<string, string> }

const noElectron: Plugin = {
  name: "no-electron",
  setup(bundle) {
    bundle.onResolve({ filter: /^electron(\/|$)/ }, (args) => ({ errors: [{ text: `the host must not import electron (imported by ${args.importer})` }] }))
  },
}

/** Builds into `dir` the host of `node_host_program.ts` and the files it needs beside it. */
export async function bundleHost(dir: string): Promise<void> {
  const bundle = (entry: string, file: string) =>
    build({
      absWorkingDir: APP,
      entryPoints: [entry],
      outfile: path.join(dir, file),
      bundle: true,
      platform: "node",
      format: "cjs",
      tsconfig: "tsconfig.desktop.json",
      external: ["electron", ...Object.keys(dependencies)],
      alias: { "jsonc-parser": "jsonc-parser/lib/esm/main.js" },
      supported: { "dynamic-import": false },
      plugins: [noElectron],
      logLevel: "silent",
    })
  await Promise.all([
    bundle("core/host/__tests__/node_host_program.ts", "host.cjs"),
    bundle("core/git/tree_worker.ts", "git-worker.cjs"),
    bundle("core/runner/script_worker.ts", "script-worker.cjs"),
  ])
  fs.cpSync(path.join(APP, "core/db/migrations"), path.join(dir, "migrations"), { recursive: true })
  fs.writeFileSync(path.join(dir, "gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n")
}

export interface HostProgram {
  readonly child: ChildProcessWithoutNullStreams
  /** The sign-in link the program printed. */
  readonly link: string
  readonly exited: Promise<number | null>
  output(): string
  /** Asks the program to stop its host, after which it ends by itself. */
  stop(): void
}

/** Runs the host bundled into `dir` on the folder `dataDir`, until it has printed its sign-in link. */
export async function startHostProgram(dir: string, dataDir: string, interfaceDir: string, env: Readonly<Record<string, string>> = {}): Promise<HostProgram> {
  const child = spawn(process.execPath, [path.join(dir, "host.cjs"), dataDir, interfaceDir, path.join(dir, "git-worker.cjs")], {
    env: { ...process.env, NODE_PATH: path.join(APP, "node_modules"), GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", ...env },
  })
  let output = ""
  child.stdout.on("data", (chunk) => (output += String(chunk)))
  child.stderr.on("data", (chunk) => (output += String(chunk)))
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve))
  const link = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", () => {
      const found = /^SIGN_IN (\S+)$/m.exec(output)?.[1]
      if (found !== undefined) resolve(found)
    })
    void exited.then((code) => reject(new Error(`the host ended with ${code}:\n${output}`)))
  })
  return { child, link, exited, output: () => output, stop: () => void child.stdin.write("stop\n") }
}
