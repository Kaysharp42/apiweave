import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { startServer, type TestServer } from "../../runner/__tests__/auth_test_servers"
import { EXIT_PASSED, EXIT_USAGE, runCli } from "../cli"
import { testFiles } from "../test_files"

const REPOSITORY = path.join(__dirname, "..", "__fixtures__", "workspace-repo")

let api: TestServer
let dir: string
let checkout: string
let tests: string

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-files-"))
  checkout = path.join(dir, "checkout")
  tests = path.join(checkout, "tests")
  fs.cpSync(REPOSITORY, tests, { recursive: true })
  fs.mkdirSync(path.join(checkout, "fixtures"))
  fs.mkdirSync(path.join(checkout, ".git"))
  for (const file of ["private.txt", "checkout/.git/HEAD", "checkout/.git/config", "checkout/fixtures/invoice.txt"]) fs.writeFileSync(path.join(dir, file), "MARKfile")
  fs.symlinkSync(path.join(dir, "private.txt"), path.join(checkout, "fixtures", "link.txt"))
  api = await startServer((_request, response) => response.writeHead(200, { "content-type": "application/json" }).end('{"status":"ok"}'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await api.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** Runs a workflow of the repository that sends `file`; a relative path counts from the checkout, where CI runs. */
async function send(name: string, options: readonly string[] = [], target = tests) {
  const file = path.isAbsolute(name) ? name : `${path.relative(process.cwd(), checkout)}/${name}`
  const workflow = path.join(tests, "workflows", "standalone-ping--wf_standalone.json")
  const config = { method: "POST", url: `${api.base}/collect`, bodyType: "form-data", formDataEntries: [{ key: "f", type: "file", value: file, active: true }] }
  const written = JSON.parse(fs.readFileSync(workflow, "utf8")) as { nodes: { type: string; config?: unknown }[]; selectedEnvironmentId?: null }
  for (const node of written.nodes) if (node.type === "http-request") node.config = config
  fs.writeFileSync(workflow, JSON.stringify(written))
  fs.writeFileSync(path.join(checkout, "ping.json"), JSON.stringify({ workflow: { ...written, variables: {}, selectedEnvironmentId: null } }))
  let stderr = ""
  const code = await runCli(["run", target, ...(target === tests ? ["-w", "wf_standalone", "--var", "baseUrl=x"] : []), ...options], {
    env: {},
    cwd: checkout,
    stdout: { write: () => true },
    stderr: { write: (text) => (stderr += text) },
  })
  return { code, stderr, sent: api.received.splice(0).filter((request) => request.body.includes("MARKfile")).length }
}

it("sends the files of the tests' own checkout, and none that lies or leads outside it", async () => {
  for (const file of ["fixtures/invoice.txt", path.join(checkout, "fixtures", "invoice.txt"), "tests/../fixtures/invoice.txt"]) {
    expect(await send(file), file).toMatchObject({ code: EXIT_PASSED, sent: 1 })
  }
  for (const file of [path.join(dir, "private.txt"), "../private.txt", "fixtures/link.txt"]) {
    const refused = await send(file)
    expect(refused, file).toMatchObject({ code: EXIT_USAGE, sent: 0 })
    expect(refused.stderr).toContain(`workflow "Standalone ping" sends`)
    // The option as printed names the file itself, not a link to it, and lets it through.
    const [, printed = ""] = /--allow-file (\S+)$/m.exec(refused.stderr) ?? []
    expect(path.resolve(printed), file).toBe(fs.realpathSync(path.resolve(checkout, file)))
    expect(await send(file, ["--allow-file", path.resolve(printed)]), printed).toMatchObject({ code: EXIT_PASSED, sent: 1 })
  }
  for (const allowed of ["../private.txt", ".."]) {
    expect(await send("../private.txt", ["--allow-file", allowed]), allowed).toMatchObject({ code: EXIT_PASSED, sent: 1 })
  }
})

it("never sends a file inside a git folder, also when it is named", async () => {
  // CI systems leave the token they cloned with in .git/config.
  for (const options of [[], ["--allow-file", ".git/config"], ["--allow-file", ".git"], ["--allow-file", ".."]]) {
    const refused = await send(".git/config", options)
    expect(refused, options.join(" ")).toMatchObject({ code: EXIT_USAGE, sent: 0 })
    expect(refused.stderr).toContain("Files inside a git folder are never sent.")
    expect(refused.stderr).not.toContain("add:")
  }
})

it("does not open a home folder to a workflow file that lies in it", async () => {
  const file = path.join(checkout, "ping.json")
  expect(await send("fixtures/invoice.txt", [], file)).toMatchObject({ code: EXIT_PASSED, sent: 1 })
  vi.spyOn(os, "userInfo").mockReturnValue({ ...os.userInfo(), homedir: checkout })
  expect(await send("fixtures/invoice.txt", [], file)).toMatchObject({ code: EXIT_USAGE, sent: 0 })
})

it("never takes the whole disk for the tests' own folder, also for a user without a home", async () => {
  vi.spyOn(os, "userInfo").mockImplementation(() => {
    throw new Error("no such user")
  })
  const root = path.parse(dir).root
  // A file that lies in the root of the file system: its folder is everything.
  const topLevel = path.join(root, fs.readdirSync(root, { withFileTypes: true }).find((entry) => !entry.isSymbolicLink())!.name)
  const mayRead = await testFiles(topLevel, false, [])
  expect(mayRead(fs.realpathSync(path.join(dir, "private.txt")))).toBe(false)
})

it("takes only a repository git would take for a checkout", async () => {
  fs.rmSync(path.join(checkout, ".git"), { recursive: true })
  const outside = fs.realpathSync(path.join(dir, "private.txt"))
  const mayRead = async (): Promise<boolean> => (await testFiles(tests, true, []))(outside)
  // An empty folder somebody put there.
  fs.mkdirSync(path.join(dir, ".git"))
  expect(await mayRead()).toBe(false)
  fs.writeFileSync(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n")
  expect(await mayRead()).toBe(true)
  // A worktree or a submodule has a file that points to the repository.
  fs.renameSync(path.join(dir, ".git"), path.join(dir, "store"))
  fs.writeFileSync(path.join(dir, ".git"), "gitdir: store\n")
  expect(await mayRead()).toBe(true)
  fs.writeFileSync(path.join(dir, ".git"), "gitdir: nowhere\n")
  expect(await mayRead()).toBe(false)
})
