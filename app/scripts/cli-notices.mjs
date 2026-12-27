// The licence texts of the packages esbuild put inside the CLI's files, which have to travel with them.
import fs from "node:fs"
import path from "node:path"

const LICENCE = /^(licen[cs]e|copying)/i
const NOTICE = /^notice/i

/** `ownTexts` holds `<package name>.txt` for a package that publishes no licence file. */
export function cliNotices(appDir, metafiles, ownTexts) {
  const inputs = metafiles.flatMap(({ outputs }) => Object.values(outputs).flatMap((output) => Object.entries(output.inputs)))
  const folders = new Set(
    inputs.flatMap(([file, { bytesInOutput }]) => (bytesInOutput > 0 && /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0]) || []),
  )
  return [...folders]
    .sort()
    .map((folder) => {
      const dir = path.join(appDir, folder)
      const { name, version, license } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"))
      const files = fs.readdirSync(dir).filter((file) => LICENCE.test(file) || NOTICE.test(file)).map((file) => path.join(dir, file))
      if (!files.some((file) => LICENCE.test(path.basename(file)))) {
        const own = path.join(ownTexts, `${name}.txt`)
        if (!fs.existsSync(own)) throw new Error(`${name} ${version} is bundled into the CLI and has no licence file: put its text in ${own}`)
        files.push(own)
      }
      return [`${name} ${version} (${license})`, ...files.map((file) => fs.readFileSync(file, "utf8").trim())].join("\n\n")
    })
    .join(`\n\n${"-".repeat(80)}\n\n`)
}
