import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { appendBlockmap } from "app-builder-lib/out/targets/differentialUpdateInfoBuilder.js"
import { afterEach, beforeEach, expect, it } from "vitest"
// @ts-expect-error -- a plain build script without types
import { artifactBuildCompleted } from "../../scripts/embed-appimage-update-info.mjs"

const INFO_OFFSET = 64
const INFO_SIZE = 1024

/** The smallest ELF file with an empty `.upd_info` section, then a payload. */
function fakeAppImage(): Buffer {
  const names = Buffer.from("\0.upd_info\0.shstrtab\0")
  const namesOffset = INFO_OFFSET + INFO_SIZE
  const tableOffset = namesOffset + names.length

  const header = Buffer.alloc(INFO_OFFSET)
  header.write("\x7fELF\x02\x01", "latin1")
  header.writeBigUInt64LE(BigInt(tableOffset), 40)
  header.writeUInt16LE(64, 58)
  header.writeUInt16LE(3, 60)
  header.writeUInt16LE(2, 62)

  const section = (name: number, offset: number, size: number): Buffer => {
    const entry = Buffer.alloc(64)
    entry.writeUInt32LE(name, 0)
    entry.writeBigUInt64LE(BigInt(offset), 24)
    entry.writeBigUInt64LE(BigInt(size), 32)
    return entry
  }
  return Buffer.concat([
    header,
    Buffer.alloc(INFO_SIZE),
    names,
    section(0, 0, 0),
    section(1, INFO_OFFSET, INFO_SIZE),
    section(11, namesOffset, names.length),
    Buffer.alloc(100_000, "payload"),
  ])
}

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "apiweave-appimage-"))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

it("embeds the update information and keeps the in-app update metadata true", async () => {
  const file = path.join(dir, "APIWeave-1.2.0-linux-x86_64.AppImage")
  const original = fakeAppImage()
  writeFileSync(file, original)
  const event = {
    file,
    updateInfo: await appendBlockmap(file),
    packager: {
      appInfo: { version: "1.2.0" },
      config: { publish: [{ provider: "generic" }, { provider: "github", owner: "someone", repo: "app" }] },
    },
  }

  await artifactBuildCompleted(event)

  const bytes = readFileSync(file)
  const info = bytes.toString("utf8", INFO_OFFSET, bytes.indexOf(0, INFO_OFFSET))
  expect(info).toBe("gh-releases-zsync|someone|app|latest|APIWeave-*-linux-x86_64.AppImage.zsync")

  // electron-updater checks the sha512, and builds the file from the block map.
  expect(event.updateInfo.sha512).toBe(createHash("sha512").update(bytes).digest("base64"))
  const mapEnd = bytes.length - 4
  const mapStart = mapEnd - bytes.readUInt32BE(mapEnd)
  expect(mapStart).toBe(original.length)
  const fresh = path.join(dir, "fresh.AppImage")
  writeFileSync(fresh, bytes.subarray(0, mapStart))
  await appendBlockmap(fresh)
  expect(readFileSync(fresh).equals(bytes)).toBe(true)
})
