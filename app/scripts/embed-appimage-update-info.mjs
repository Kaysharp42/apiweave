// electron-builder `artifactBuildCompleted` hook: writes the AppImage update
// information (https://github.com/AppImage/AppImageSpec/blob/master/draft.md#update-information)
// that AppImageUpdate, AppManager and similar tools read to find new releases.
// electron-builder has no option for it (electron-userland/electron-builder#10714).
//
// The information sits in the runtime at the head of the file, which the block
// map appended to the file and the sha512 in latest-linux.yml both cover. So the
// block map is rebuilt and `event.updateInfo` corrected here; electron-builder
// uploads the file and writes the manifest only after this hook resolves.
import { open } from "node:fs/promises"
import path from "node:path"
import { appendBlockmap } from "app-builder-lib/out/targets/differentialUpdateInfoBuilder.js"

const SECTION = ".upd_info"

/** File offset and size of a section in a 64-bit little-endian ELF file. */
async function findSection(file, name) {
  const read = async (position, length) => {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position)
    if (bytesRead !== length) throw new Error("The AppImage runtime is truncated")
    return buffer
  }

  const header = await read(0, 64)
  if (header.toString("latin1", 0, 6) !== "\x7fELF\x02\x01") {
    throw new Error("The AppImage runtime is not a 64-bit little-endian ELF file")
  }
  const entrySize = header.readUInt16LE(58)
  const table = await read(Number(header.readBigUInt64LE(40)), entrySize * header.readUInt16LE(60))
  const section = (index) => {
    const entry = table.subarray(index * entrySize, (index + 1) * entrySize)
    return {
      nameOffset: entry.readUInt32LE(0),
      offset: Number(entry.readBigUInt64LE(24)),
      size: Number(entry.readBigUInt64LE(32)),
    }
  }

  const nameTable = section(header.readUInt16LE(62))
  const names = await read(nameTable.offset, nameTable.size)
  for (let index = 0; index < table.length / entrySize; index++) {
    const { nameOffset, offset, size } = section(index)
    if (names.toString("latin1", nameOffset, names.indexOf(0, nameOffset)) === name) return { offset, size }
  }
  throw new Error(`The AppImage runtime has no ${name} section`)
}

export async function artifactBuildCompleted(event) {
  if (!event.file.endsWith(".AppImage")) return

  const { config, appInfo } = event.packager
  const { owner, repo } = config.publish.find(({ provider }) => provider === "github")
  // `*` stands for the version, so the same text finds every later release.
  const fileName = path.basename(event.file).replace(appInfo.version, "*")
  const updateInformation = Buffer.from(`gh-releases-zsync|${owner}|${repo}|latest|${fileName}.zsync`)

  const file = await open(event.file, "r+")
  try {
    const { offset, size } = await findSection(file, SECTION)
    // The runtime reads the section as a NUL-terminated string.
    if (updateInformation.length >= size) throw new Error(`The update information does not fit in ${SECTION}`)
    const contents = Buffer.alloc(size)
    updateInformation.copy(contents)
    await file.write(contents, 0, size, offset)

    // Drop the old block map: its data, then a 4-byte length.
    const { size: fileSize } = await file.stat()
    await file.truncate(fileSize - event.updateInfo.blockMapSize - 4)
  } finally {
    await file.close()
  }
  event.updateInfo = await appendBlockmap(event.file)
  console.log(`  • embedded AppImage update information  ${updateInformation}`)
}
