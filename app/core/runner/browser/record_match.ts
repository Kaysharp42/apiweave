// fallow-ignore-file complexity -- the matcher runs in the page as one self-contained function, so its rules cannot be split over modules
/** Name of the selector engine that checks one fact of a record: `apiweave-has={"text":"A02","column":"Order"}`. */
export const RECORD_ENGINE = "apiweave-has"

/** One cell of a table row, or one part of a list item or card, and its place there (1 is the first). */
export interface RecordCell {
  readonly cell: Element
  readonly column: number
}

/** What a record (table row, list item, card) shows, read the same way while recording and in a run. */
export interface RecordMatcher {
  /** The engine: `[root]` when `root` holds the fact in `body`, else nothing. */
  queryAll(root: Element, body: string): Element[]
  clean(text: string | null | undefined): string
  /** `element`'s text without what was typed or chosen in it, and without button labels. */
  text(element: Element): string
  cells(row: Element): RecordCell[]
  /** The parts of a list item or card: its child elements, inside any wrapper that holds nothing else. Empty when it has text of its own beside them. */
  parts(item: Element): RecordCell[]
  /** Each column's header text; a column without one, or sharing it, is absent. */
  headers(row: Element): Map<number, string>
  pieces(root: Element): { readonly text: string; readonly from: Element }[]
  holds(root: Element, fact: { readonly text: string; readonly column?: string | number }): boolean
  /** The nearest heading above `element`, or around it, as a person reading the page would say what it is under. */
  heading(element: Element): Element | null
}

/**
 * In the page: reads a record's texts. Self-contained, because it runs both as a
 * Playwright selector engine (a run) and beside the chooser (a recording), so
 * that both read a cell the same way. It never reads what a person typed or
 * chose: fields, options, rich text and button labels are left out.
 */
export function recordMatcher(): RecordMatcher {
  const ROW = "tr,[role=row]"
  const TABLE = "table,[role=table],[role=grid],[role=treegrid]"
  const HEADER = "th,[role=columnheader],thead td"
  const CELL = "td,th,[role=cell],[role=gridcell],[role=rowheader],[role=columnheader]"
  const LEFT_OUT = "input,select,textarea,button,[role=button],script,style,template,noscript,[hidden],[contenteditable]:not([contenteditable=false i]),[role=textbox],[role=combobox],[role=listbox]"
  const HEADING = "h1,h2,h3,h4,h5,h6,[role=heading]"
  const CLOSED = "section,article,aside,nav,header,footer,ul,ol,dl,table,form,fieldset,dialog,details,[role=dialog],[role=region],[role=list],[role=grid],[role=table]"
  const NESTED = "tr,li,article,[role=row],[role=listitem],[role=treeitem]"
  // Valid only within one synchronous query, so a changed page is never read from here.
  let tables = new Map<Element, { readonly spans: boolean; headers?: Map<number, string> }>()
  let headings = new Map<Node, Element[]>()
  const m = {
    clean(text: string | null | undefined): string {
      return (text ?? "").replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim()
    },
    table(row: Element): { readonly spans: boolean; headers?: Map<number, string>; readonly element: Element } | null {
      const element = row.closest(TABLE)
      if (element === null) return null
      let known = tables.get(element)
      if (known === undefined) {
        if (tables.size === 0) queueMicrotask(() => (tables = new Map()))
        known = { spans: element.querySelector("[rowspan]:not([rowspan='1'])") !== null }
        tables.set(element, known)
      }
      return Object.assign(known, { element })
    },
    /** The row's cells with their columns; a cell that spans down from an earlier row belongs to this one too. */
    cells(row: Element, depth = 0): RecordCell[] {
      const taken: RecordCell[] = []
      if (depth < 50 && m.table(row)?.spans === true) {
        let above = row.previousElementSibling
        for (let distance = 1; above !== null && distance < 50; distance++, above = above.previousElementSibling)
          if (above.matches(ROW))
            for (const cell of Array.from(above.children))
              if (cell instanceof HTMLTableCellElement && cell.rowSpan > distance) {
                const at = m.cells(above, depth + distance).find((other) => other.cell === cell)
                if (at !== undefined) taken.push(at)
              }
      }
      const all = [...taken]
      let column = 1
      for (const cell of Array.from(row.children)) {
        if (!cell.matches(CELL)) continue
        while (taken.some((other) => other.column === column)) column++
        const stated = Number(cell.getAttribute("aria-colindex"))
        if (Number.isInteger(stated) && stated > 0) column = stated
        all.push({ cell, column })
        column += cell instanceof HTMLTableCellElement ? cell.colSpan : 1
      }
      return all.sort((a, b) => a.column - b.column)
    },
    parts(item: Element): RecordCell[] {
      let box = item
      for (;;) {
        for (let node = box.firstChild; node !== null; node = node.nextSibling) if (node.nodeType === Node.TEXT_NODE && m.clean(node.nodeValue) !== "") return []
        const only = box.children.length === 1 ? box.children[0]! : null
        if (only === null || only.children.length === 0) break
        box = only
      }
      return Array.from(box.children, (cell, index) => ({ cell, column: index + 1 }))
    },
    headers(row: Element): Map<number, string> {
      const table = row.matches(ROW) ? m.table(row) : null
      if (table === null) return new Map()
      if (table.headers !== undefined) return table.headers
      const found = new Map<number, string>()
      const rows = new Set<Element>()
      for (const cell of Array.from(table.element.querySelectorAll(HEADER))) {
        const parent = cell.parentElement
        // A row that starts with its own <th> is a data row, not the header.
        if (parent !== null && cell.closest(TABLE) === table.element && Array.from(parent.children).every((other) => other.matches(HEADER) || (!other.matches(CELL) && other.textContent === "")))
          rows.add(parent)
        if (rows.size > 3) break
      }
      for (const header of rows) for (const { cell, column } of m.cells(header)) found.set(column, m.clean(cell.textContent))
      const labels = [...found.values()]
      for (const [column, label] of found)
        if (label === "" || label.length > 80 || labels.filter((other) => other === label).length > 1) found.delete(column)
      table.headers = found
      return found
    },
    text(element: Element): string {
      let text = ""
      for (let node = element.firstChild; node !== null; node = node.nextSibling)
        if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue ?? ""
        else if (node instanceof Element && !node.matches(LEFT_OUT)) text += ` ${m.text(node)} `
      return text
    },
    /** Every whole piece of text in `root`: each element that has text of its own, and each run of that text. */
    pieces(root: Element): { readonly text: string; readonly from: Element }[] {
      const found: { readonly text: string; readonly from: Element }[] = []
      const visit = (element: Element): void => {
        const runs: string[] = []
        for (let node = element.firstChild; node !== null; node = node.nextSibling)
          if (node.nodeType === Node.TEXT_NODE) {
            const run = m.clean(node.nodeValue)
            if (run !== "") runs.push(run)
          }
        if (runs.length > 0) for (const text of new Set([m.clean(m.text(element)), ...runs])) found.push({ text, from: element })
        for (const child of [...Array.from(element.children), ...Array.from(element.shadowRoot?.children ?? [])])
          if (!child.matches(LEFT_OUT) && !(child.matches(NESTED) && root.matches(NESTED))) visit(child)
      }
      if (!root.matches(LEFT_OUT)) visit(root)
      return found
    },
    holds(root: Element, fact: { readonly text: string; readonly column?: string | number }): boolean {
      const text = m.clean(fact.text)
      const has = (element: Element): boolean =>
        (element.shadowRoot !== null || (element.textContent ?? "").length >= text.replace(/ /g, "").length) && m.pieces(element).some((piece) => piece.text === text)
      if (fact.column === undefined) return element_has(root)
      const column = fact.column
      return (root.matches(ROW) ? m.cells(root) : m.parts(root)).some((at) => has(at.cell) && (typeof column === "number" ? at.column === column : m.headers(root).get(at.column) === m.clean(column)))
      function element_has(element: Element): boolean {
        return m.pieces(element).some((piece) => piece.text === text)
      }
    },
    heading(element: Element): Element | null {
      for (let at: Element | undefined = element; at !== undefined; at = (at.getRootNode() as Partial<ShadowRoot>).host) {
        const root = at.getRootNode() as Document | ShadowRoot
        let all = headings.get(root)
        if (all === undefined) {
          if (headings.size === 0) queueMicrotask(() => (headings = new Map()))
          all = Array.from(root.querySelectorAll(HEADING))
          headings.set(root, all)
        }
        for (let index = all.length - 1; index >= 0; index--) {
          const heading = all[index]!
          if (heading === at || (heading.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue
          // A heading of a section, record or menu that ended before the element is not about it.
          if (heading.contains(at) || (heading.closest(CLOSED)?.contains(at) ?? true)) return heading
        }
      }
      return null
    },
    queryAll(root: Element, body: string): Element[] {
      const wanted = JSON.parse(body) as { text: string; column?: string | number; under?: string }
      if (wanted.under !== undefined) return m.clean(m.heading(root)?.textContent) === m.clean(wanted.under) ? [root] : []
      return m.holds(root, wanted) ? [root] : []
    },
  }
  return m
}
