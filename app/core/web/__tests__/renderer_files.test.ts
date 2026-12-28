import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { CONTENT_SECURITY_POLICY, WEB_CONTENT_SECURITY_POLICY } from "../content_security"
import { diskFile, rendererFile } from "../renderer_files"

const PAGE = "<!doctype html><title>the page</title>"
let dir: string

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-renderer-"))
  fs.writeFileSync(path.join(dir, "index.html"), PAGE)
  fs.mkdirSync(path.join(dir, "assets"))
  fs.writeFileSync(path.join(dir, "assets", "a.js"), "1")
  // Stands for a filesystem that does not tell capitals apart, where this spelling is the page.
  if (!fs.existsSync(path.join(dir, "INDEX.HTML"))) fs.symlinkSync("index.html", path.join(dir, "INDEX.HTML"))
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe("rendererFile", () => {
  it.each([
    "/",
    "/index.html",
    "/a/page",
    "/./index.html",
    "/%2Findex.html",
    "/%2e%2Findex.html",
    "/assets%2F..%2Findex.html",
    "/%69ndex.html",
    "/INDEX.HTML",
  ])("sends the page's policy with %s, for the window and for the web interface", async (spelling) => {
    for (const [origin, policy] of [
      ["app://local", CONTENT_SECURITY_POLICY],
      ["http://apiweave.localhost", WEB_CONTENT_SECURITY_POLICY],
    ] as const) {
      const answer = await rendererFile(dir, new URL(origin + spelling).pathname, policy, diskFile)
      expect(await answer.text()).toBe(PAGE)
      expect(answer.headers.get("Content-Security-Policy")).toBe(policy)
    }
  })

  it("sends no policy with a file that is not the page", async () => {
    const answer = await rendererFile(dir, "/assets/a.js", CONTENT_SECURITY_POLICY, diskFile)
    expect([answer.status, answer.headers.get("Content-Security-Policy")]).toEqual([200, null])
  })
})
