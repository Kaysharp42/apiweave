import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { findLaunchNode } from "../connect/node_runtime"

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "launch-node-"))
  for (const dir of ["bin", "home", "project"]) fs.mkdirSync(path.join(root, dir))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** A version manager's `node`: which version answers depends on the folder it is run in. */
function shim(versions: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const cases = Object.entries(versions).map(([folder, version]) => `*/${folder}) echo "${version} /real/${folder}/node" ;;`)
  fs.writeFileSync(path.join(root, "bin", "node"), `#!/bin/sh\ncase "$PWD" in ${cases.join(" ")} *) echo "no version is set" >&2; exit 1 ;; esac\n`, { mode: 0o755 })
  return { PATH: path.join(root, "bin") }
}

describe.skipIf(process.platform === "win32")("the Node.js a launched agent gets", () => {
  const find = (env: NodeJS.ProcessEnv) => findLaunchNode(path.join(root, "project"), env, path.join(root, "home"))

  it("is the home folder's, by its real path, though the project pins an old one", async () => {
    await expect(find(shim({ home: "22.1.0", project: "18.0.0" }))).resolves.toEqual({ path: "/real/home/node", problem: null })
  })

  it("is the project's only where the home folder gives none", async () => {
    await expect(find(shim({ project: "22.1.0" }))).resolves.toEqual({ path: "/real/project/node", problem: null })
  })

  it("is none, and no failure, where `node` cannot even be started", async () => {
    await expect(find({ ...shim({ home: "22.1.0" }), BROKEN: "a\0b" })).resolves.toMatchObject({ path: null })
  })

  it("is none where neither folder gives one new enough", async () => {
    await expect(find(shim({ home: "18.0.0", project: "18.0.0" }))).resolves.toMatchObject({ path: null })
  })
})
