/**
 * What a frame shows as text, which of it holds a secret, and which elements to
 * paint over for it. The frame is read and painted in the page; the comparison
 * happens here, so no secret ever enters the page.
 *
 * Every secret is looked for in each element's own text, with invisible
 * characters dropped and any run of spaces and line breaks read as one space. A
 * distinctive secret is also looked for in the running text of the frame, in any
 * case and with all spaces dropped, so it is found when split over elements.
 */
import type { Frame, JSHandle } from "playwright-core"
import { INVISIBLE, MIN_MASKED_SECRET_LENGTH, foldCase, isDistinctiveSecret } from "../secret_masker"

/** A frame's text, piece by piece: first what reads as running text, then what does not. */
export interface ShownText {
  readonly texts: readonly string[]
  /** Which entry each piece belongs to. An entry is what one element shows. */
  readonly owners: readonly number[]
  /** How many of the pieces read as running text. */
  readonly flow: number
}

/** The same, with what stays in the page: the element of each entry. */
export interface ShownPage extends ShownText {
  readonly elements: readonly Element[]
  /** Entries of generated content that may be drawn outside their element, so painting it would not cover them. */
  readonly stray: readonly boolean[]
}

/** The elements painted over, and where they and the text they were painted for are now. */
export interface Painted {
  readonly targets: Element[]
  readonly places: () => number[]
}

const SPACES = /\s+/g

const collapsed = (text: string): string => text.replace(INVISIBLE, "").replace(SPACES, " ")
const packed = (text: string): string => foldCase(text.replace(INVISIBLE, "").replace(SPACES, ""))

/** Entries whose own text holds a value. */
function ownHits({ texts, owners }: ShownText, values: readonly string[]): number[] {
  const needles = values.map((value) => collapsed(value).trim()).filter((value) => value.length >= MIN_MASKED_SECRET_LENGTH)
  const own: string[] = []
  texts.forEach((text, index) => {
    const owner = owners[index]!
    own[owner] = (own[owner] ?? "") + text
  })
  return own.flatMap((text, owner) => {
    const read = collapsed(text)
    // As written too: collapsing can leave a value too short to look for.
    return needles.some((needle) => read.includes(needle)) || values.some((value) => text.includes(value)) ? [owner] : []
  })
}

/** Entries that take part in a distinctive value anywhere in the running text. */
function runningHits({ texts, owners, flow }: ShownText, values: readonly string[]): number[] {
  const needles = values.filter(isDistinctiveSecret).map(packed)
  if (needles.length === 0) return []
  let all = ""
  const starts: number[] = []
  const at: number[] = []
  texts.forEach((text, index) => {
    const piece = packed(text)
    if (piece === "") return
    // What does not read as running text must not join its neighbour.
    if (index >= flow && owners[index] !== owners[index - 1]) all += "\0"
    starts.push(all.length)
    at.push(owners[index]!)
    all += piece
  })
  return needles.flatMap((needle) => piecesHolding(all, starts, needle).map((piece) => at[piece]!))
}

/** The pieces that any occurrence of `needle` in the joined text runs through. */
function piecesHolding(all: string, starts: readonly number[], needle: string): number[] {
  const pieces: number[] = []
  for (let found = all.indexOf(needle); found !== -1; found = all.indexOf(needle, found + 1)) {
    let low = 0
    let high = starts.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (starts[middle]! <= found) low = middle + 1
      else high = middle
    }
    for (let piece = low - 1; piece < starts.length && starts[piece]! < found + needle.length; piece++) pieces.push(piece)
  }
  return pieces
}

/** The entries that show one of `values`. */
function findSecrets(shown: ShownText, values: readonly string[]): number[] {
  return [...new Set([...ownHits(shown, values), ...runningHits(shown, values)])]
}

/** What a frame shows, and which of its entries hold one of `values`. */
export async function findInFrame(frame: Frame, values: readonly string[]): Promise<{ shown: JSHandle<ShownPage>; hits: number[] }> {
  const shown = await frame.evaluateHandle(readShown)
  // Three strings: thousands of array entries cost more to bring over than to read.
  const { all, lengths, owners, flow } = await shown.evaluate((page) => ({
    all: page.texts.join(""),
    lengths: page.texts.map((text) => text.length).join(),
    owners: page.owners.join(),
    flow: page.flow,
  }))
  let at = 0
  const texts = lengths === "" ? [] : lengths.split(",").map((length) => all.slice(at, (at += Number(length))))
  return { shown, hits: findSecrets({ texts, owners: owners === "" ? [] : owners.split(",").map(Number), flow }, values) }
}

/**
 * In the page: everything under `body` that shows text, in reading order: text
 * nodes, field values and placeholders, options, the alt text of an image that
 * did not load, and `content` from CSS. Open shadow roots are read where their
 * slots put them. A closed shadow root cannot be reached from script, and a
 * child frame is a document of its own. Changes nothing.
 */
function readShown(): ShownPage {
  const elements: Element[] = []
  const stray: boolean[] = []
  const texts: string[] = []
  const owners: number[] = []
  const aside: Array<[string, number]> = []
  const entry = (element: Element, anywhere = false): number => {
    stray.push(anywhere)
    return elements.push(element) - 1
  }
  const add = (text: string, owner: number, running: boolean): void => {
    if (text === "") return
    if (!running) aside.push([text, owner])
    else {
      texts.push(text)
      owners.push(owner)
    }
  }
  const cased = (text: string, transform: string): string => {
    if (transform === "uppercase") return text.toUpperCase()
    if (transform === "lowercase") return text.toLowerCase()
    return text.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase())
  }
  /** The strings of a computed `content`: quoted ones, and what `attr()` names where the browser leaves it in. */
  const contentOf = (element: Element, content: string): string => {
    if (content === "none" || content === "normal") return ""
    let text = ""
    for (const [, quoted, attribute] of content.matchAll(/"((?:\\.|[^"\\])*)"|attr\(\s*([^\s,)]+)/g)) {
      text +=
        attribute !== undefined
          ? (element.getAttribute(attribute) ?? "")
          : quoted!.replace(/\\(?:([0-9a-f]{1,6}) ?|(.))/gi, (_, hex: string | undefined, char: string) =>
              hex === undefined ? char : String.fromCodePoint(Number.parseInt(hex, 16)),
            )
    }
    return text
  }

  /** One element being read: whether it is in the page, whether its text reads as running text, and its entry. */
  interface At {
    readonly element: Element
    readonly style: CSSStyleDeclaration
    readonly inPage: boolean
    readonly running: boolean
    readonly own: () => number
  }
  const visit = (element: Element, style: CSSStyleDeclaration, parent: (() => number) | null, rendered: boolean): At => {
    const inPage = rendered && style.display !== "none"
    let made: number | undefined
    // An element without a box of its own is painted through the one around it.
    const own = style.display === "contents" && parent !== null ? parent : (): number => (made ??= entry(element))
    return { element, style, inPage, running: inPage && style.visibility === "visible", own }
  }
  const read = ({ element, style, running, own }: At, text: string): void => {
    add(text, own(), running)
    if (style.textTransform !== "none" && text.trim() !== "") add(cased(text, style.textTransform), entry(element), false)
  }
  /** Whether generated content may be drawn outside the box of its element. */
  const strays = ({ element, style }: At, pseudo: CSSStyleDeclaration): boolean => {
    if (pseudo.position !== "static" || pseudo.float !== "none" || pseudo.transform !== "none") return true
    return style.overflowX === "visible" && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1
  }
  const generated = (at: At, name: "::before" | "::after"): void => {
    const pseudo = getComputedStyle(at.element, name)
    const text = contentOf(at.element, pseudo.content)
    if (text === "" || pseudo.display === "none") return
    const anywhere = strays(at, pseudo)
    add(text, anywhere ? entry(at.element, true) : at.own(), at.running && pseudo.visibility === "visible")
    if (pseudo.textTransform !== "none") add(cased(text, pseudo.textTransform), entry(at.element, anywhere), false)
  }
  const field = (at: At, element: HTMLInputElement | HTMLTextAreaElement): void => {
    read(at, element.value)
    if (element.value === "") read(at, element.placeholder)
    if (element.type === "image") read(at, (element as HTMLInputElement).alt)
  }
  /** Each option apart, and all painted through the box that shows the chosen one. */
  const list = ({ style, running }: At, element: HTMLSelectElement): void => {
    const all = element.multiple || element.size > 1
    for (const option of Array.from(element.options)) {
      const shown = entry(element)
      add(option.label, shown, running && (all || option.selected))
      if (option.textContent !== option.label) add(option.textContent ?? "", shown, false)
      if (style.textTransform !== "none") add(cased(option.label, style.textTransform), entry(element), false)
    }
    for (const group of Array.from(element.querySelectorAll("optgroup"))) add(group.label, entry(element), false)
  }
  const child = (at: At, node: Node, inside: boolean): void => {
    if (node instanceof Element) walk(node, at.own, inside)
    else if (node.nodeType !== Node.TEXT_NODE) return
    else if (inside) read(at, (node as Text).data)
    else add((node as Text).data, at.own(), false)
  }
  /** What the element draws inside it: its shadow tree, what its slot takes, or its own nodes. */
  const contents = (at: At): void => {
    const { element, inPage } = at
    if (element.shadowRoot !== null) {
      for (const node of Array.from(element.shadowRoot.childNodes)) child(at, node, inPage)
      // What no slot takes is not on screen.
      for (const node of Array.from(element.childNodes)) if ((node as Element | Text).assignedSlot === null) child(at, node, false)
      return
    }
    const slotted = element instanceof HTMLSlotElement ? element.assignedNodes() : []
    for (const node of slotted.length > 0 ? slotted : Array.from(element.childNodes)) child(at, node, inPage)
  }
  const other = (at: At): void => {
    const { element, style, inPage } = at
    if (element instanceof HTMLImageElement && (!element.complete || element.naturalWidth === 0)) read(at, element.alt)
    const content = contentOf(element, style.content)
    if (content !== "") read(at, content)
    if (inPage) generated(at, "::before")
    contents(at)
    if (inPage) generated(at, "::after")
  }
  const walk = (element: Element, parent: (() => number) | null, rendered: boolean): void => {
    const style = getComputedStyle(element)
    // Not text on the page, unless a style shows it. Reading it would cost time, and footage for nothing.
    if (style.display === "none" && element.matches("script, style, noscript")) return
    const at = visit(element, style, parent, rendered)
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) field(at, element)
    else if (element instanceof HTMLSelectElement) list(at, element)
    else other(at)
  }

  const root = document.body ?? document.documentElement
  if (root !== null) walk(root, null, true)
  const flow = texts.length
  for (const [text, owner] of aside) {
    texts.push(text)
    owners.push(owner)
  }
  return { elements, stray, texts, owners, flow }
}

/**
 * In the page: set `mark` on what has to be painted to cover the entries in
 * `hits`. That is the entry's element, or the nearest one around it whose box
 * holds all of its text: text wider than its box would show past the paint.
 * Null, with nothing marked, when that cannot be told.
 */
export function paintShown(shown: ShownPage, { hits, mark }: { hits: number[]; mark: string }): Painted | null {
  /** Where the element's own text is drawn inside the window. */
  const textRects = (element: Element): DOMRect[] => {
    const rects: DOMRect[] = []
    const range = document.createRange()
    const visit = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        // Word by word: kept spaces at a line's end reach past the box and show nothing.
        for (const word of (node as Text).data.matchAll(/\S+/g)) {
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          rects.push(...Array.from(range.getClientRects()))
        }
      } else if (node instanceof Element && getComputedStyle(node).display === "contents") inside(node)
    }
    const inside = (of: Element): void => {
      const slotted = of instanceof HTMLSlotElement ? of.assignedNodes() : []
      for (const node of slotted.length > 0 ? slotted : Array.from(of.childNodes)) visit(node)
      for (const node of Array.from(of.shadowRoot?.childNodes ?? [])) visit(node)
    }
    if (!(element instanceof HTMLSelectElement) && !(element instanceof HTMLTextAreaElement)) inside(element)
    return rects.filter((rect) => rect.width > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight)
  }
  const holds = (target: Element, rects: readonly DOMRect[]): boolean => {
    const box = target.getBoundingClientRect()
    return rects.every((rect) => {
      // A tight line height lets letters reach a little above and below their box.
      const slack = rect.height / 4
      return (
        Math.max(rect.left, 0) >= box.left - 1 &&
        Math.min(rect.right, innerWidth) <= box.right + 1 &&
        Math.max(rect.top, 0) >= box.top - slack &&
        Math.min(rect.bottom, innerHeight) <= box.bottom + slack
      )
    })
  }
  const around = (element: Element): Element | null => {
    const root = element.parentNode
    return element.assignedSlot ?? element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  }
  /** Whether a box cuts off the text below it, given how far out of the flow that text was taken. */
  const cutsOff = (target: Element, escapes: string): boolean => {
    // The page's own overflow cuts at the window instead.
    if (target === document.body || target === document.documentElement || target.clientWidth === 0) return false
    const { overflowX, position } = getComputedStyle(target)
    if (overflowX === "visible" || escapes === "fixed") return false
    return escapes !== "absolute" || position !== "static"
  }
  /** The element, or the nearest one around it, that covers all of its text: what a box cuts off cannot show outside it. */
  const covering = (element: Element): Element | null => {
    const rects = textRects(element)
    let target: Element | null = element
    /** The position furthest out of the flow passed on the way up, which may escape a box that cuts off. */
    let escapes = ""
    while (target !== null && !cutsOff(target, escapes) && !holds(target, rects)) {
      const { position } = getComputedStyle(target)
      if (position === "fixed" || (position === "absolute" && escapes !== "fixed")) escapes = position
      target = around(target)
    }
    return target
  }
  const targets = new Set<Element>()
  const found = new Set<Element>()
  for (const hit of hits) {
    const element = shown.elements[hit]!
    const target = shown.stray[hit] === false ? covering(element) : null
    if (target === null) return null
    targets.add(target)
    found.add(element)
  }
  for (const target of targets) target.setAttribute(mark, "paint")
  const numbers = (rects: readonly DOMRect[]): number[] => rects.flatMap((rect) => [rect.x, rect.y, rect.width, rect.height])
  return {
    targets: [...targets],
    places: () => [
      ...[...targets].flatMap((element) => numbers([element.getBoundingClientRect()])),
      ...[...found].flatMap((element) => numbers([element.getBoundingClientRect(), ...textRects(element)])),
    ],
  }
}
