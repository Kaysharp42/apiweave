import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

/**
 * A host names the product, so what a page or the core says takes the name from `appName()`, which
 * has to be called when it is said. Without a host the text is the same either way, so only reading
 * the sources notices a name written by hand.
 */

/** Files that keep the name APIWeave, each for its reason. */
const FILES: readonly (readonly [RegExp, string])[] = [
  [/^core\/mcp\//, "the MCP server is APIWeave's, and no host has one"],
  [/^core\/agents\//, "no host launches agents"],
  [/^core\/cli\//, "the apiweave command keeps its name"],
  [/^core\/ipc\/handlers\/branches\.ts$/, "answers only agents over MCP"],
  [/^core\/git\/accounts\//, "no host signs in to git accounts"],
  [/^core\/browser\/install_failure\.ts$/, "no host installs a browser"],
  [/^core\/repositories\/AgentRepository\.ts$/, "about agent sessions, which no host has"],
  [/^src\/components\/WorkflowJsonEditor\.tsx$/, "the prompt describes the APIWeave workflow format"],
  [/^shared\/utils\/appName\.ts$/, "where the name is defined"],
]

/** Phrases that keep it wherever they stand. */
const PHRASES: readonly (readonly [RegExp, string])[] = [
  [/APIWeave workspace repository/g, "the name of the repository format"],
  [/APIWeave id\b/g, "an id of that format"],
  [/APIWeave 1\.6 and earlier/g, "that program, not this one"],
  [/Built on APIWeave/g, "what a product under another name is built on"],
  [/(%APPDATA%\\\\|Roaming\\\\|Application Support\/|\.config\/)APIWeave/g, "the desktop app's folder"],
  [/In the APIWeave desktop app, go to/g, "the sign-in page of the desktop app, which no host serves"],
]

const ROOT = path.resolve(__dirname, "../..")

function sources(folder: string): string[] {
  return readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = `${folder}/${entry.name}`
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sources(file)
    return /\.tsx?$/.test(file) && !/\.test\.|\.d\.ts$/.test(file) ? [file] : []
  })
}

const TEXT_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.JsxText,
])

function wrongIn(file: string): string[] {
  const tree = ts.createSourceFile(file, readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true)
  const wrong: string[] = []
  const report = (node: ts.Node, what: string): void => {
    wrong.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}: ${what}`)
  }
  const visit = (node: ts.Node, atLoad: boolean): void => {
    if (TEXT_KINDS.has(node.kind)) {
      const text = PHRASES.reduce((rest, [phrase]) => rest.replace(phrase, ""), node.getText(tree))
      if (text.includes("APIWeave")) report(node, "writes APIWeave; say appName()")
    }
    // The page has its name before its modules load; the core is told only once a host starts.
    if (atLoad && !file.startsWith("src/") && ts.isCallExpression(node) && node.expression.getText(tree) === "appName") {
      report(node, "calls appName() while the module loads")
    }
    ts.forEachChild(node, (child) => visit(child, atLoad && !ts.isFunctionLike(node)))
  }
  visit(tree, true)
  return wrong
}

describe("the product's name", () => {
  it("is never written by hand where a host's name belongs, nor read before the host has given it", () => {
    const files = ["src", "core", "shared"].flatMap(sources).filter((file) => !FILES.some(([kept]) => kept.test(file)))

    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap(wrongIn)).toEqual([])
  })
})
