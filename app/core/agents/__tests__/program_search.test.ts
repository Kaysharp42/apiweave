// Which file a program's name starts. CI runs this file on Windows as well as Linux.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { makeSandbox, makeTempDir } from "../../git/__tests__/git_test_utils"
import { GitNotInstalledError } from "../../git/git_errors"
import { GitService } from "../../git/git_service"
import { resolveExecutable, searchProgramsOnPathOnly, usersEnvironment } from "../executable"

const isWindows = process.platform === "win32"

describe("program search", () => {
  it("starts git by its full path, whatever the folder it runs in holds", async () => {
    const sandbox = makeSandbox()
    const dir = path.join(sandbox.root, "repo")
    await sandbox.service.init(dir, { initialBranch: "main" })
    // A second file called git, in the folder git is run in, and that folder named on PATH.
    if (isWindows) fs.copyFileSync(path.join(process.env["SystemRoot"]!, "System32", "whoami.exe"), path.join(dir, "git.exe"))
    else fs.writeFileSync(path.join(dir, "git"), "#!/bin/sh\nexit 9\n", { mode: 0o755 })
    const env = { ...sandbox.env, PATH: `.${path.delimiter}${process.env["PATH"]}` }
    await expect(new GitService({ hooksDir: sandbox.hooksDir, env }).status(dir)).resolves.toMatchObject({ branch: "main" })
  })

  it.skipIf(isWindows)("never starts the git a repository holds, also with none on PATH", async () => {
    const dir = makeTempDir()
    fs.writeFileSync(path.join(dir, "git"), `#!/bin/sh\necho ran > "${dir}/ran"\n`, { mode: 0o755 })
    const git = new GitService({ hooksDir: dir, env: { PATH: "." } })
    await expect(git.status(dir)).rejects.toBeInstanceOf(GitNotInstalledError)
    expect(fs.existsSync(path.join(dir, "ran"))).toBe(false)
  })

  it("holds for a command run as a process of its own, such as `apiweave run`", () => {
    const entry = path.join(makeTempDir(), "entry.cjs")
    const main = JSON.stringify(path.resolve(__dirname, "../../cli/main.ts"))
    fs.writeFileSync(entry, `require(${main}).runAsProcess("probe", async (_, io) => { io.stdout.write(String(process.env.NoDefaultCurrentDirectoryInExePath)); return 0 })`)
    const env = { ...process.env }
    delete env["NoDefaultCurrentDirectoryInExePath"]
    const app = path.resolve(__dirname, "../../..")
    expect(spawnSync(process.execPath, ["--require", "tsx/cjs", entry], { cwd: app, env, encoding: "utf8" }).stdout.trim()).toBe("1")
  })

  it.runIf(isWindows)("reads a PATH entry written in quotes", () => {
    const dir = makeTempDir()
    fs.writeFileSync(path.join(dir, "quoted.cmd"), "@exit /b 0\r\n")
    expect(resolveExecutable("quoted", { PATH: `"${dir}"` })?.toLowerCase()).toBe(path.join(dir, "quoted.cmd").toLowerCase())
  })

  it.runIf(isWindows)("makes cmd.exe look a program up on PATH, not also in the folder it starts in", () => {
    const dir = makeTempDir()
    fs.writeFileSync(path.join(dir, "probe-tool.bat"), "@echo from-this-folder\r\n")
    const env = { ...process.env }
    delete env["NoDefaultCurrentDirectoryInExePath"]
    const run = (): string => spawnSync("probe-tool", { shell: true, cwd: dir, env, encoding: "utf8" }).stdout
    expect(run()).toContain("from-this-folder")
    searchProgramsOnPathOnly(env)
    expect(run()).not.toContain("from-this-folder")
  })

  it("leaves the user's own terminals as they were", () => {
    const theirs = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
      searchProgramsOnPathOnly(env)
      // A second program of ours, started by the first with what it had.
      const next = { ...env }
      searchProgramsOnPathOnly(next)
      return usersEnvironment(next)
    }
    expect(theirs({ PATH: "a" })).toEqual({ PATH: "a" })
    expect(theirs({ PATH: "a", NoDefaultCurrentDirectoryInExePath: "" })).toEqual({ PATH: "a", NoDefaultCurrentDirectoryInExePath: "" })
  })
})
