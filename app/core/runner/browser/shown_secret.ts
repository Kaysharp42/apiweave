/**
 * What a frame shows as text, which of it holds a secret, and which elements to
 * paint over for it. The frame is read and painted in Playwright's utility
 * world, where what the page has done to built-ins does not reach, and the
 * comparison happens here, so no secret ever enters the page.
 *
 * Every secret is looked for in each element's own text, with invisible
 * characters dropped and any run of spaces and line breaks read as one space. A
 * distinctive secret is also looked for in the running text of the frame, in any
 * case and with all spaces dropped, so it is found when split over elements.
 */
import type { Frame } from "playwright-core"
import { INVISIBLE, MIN_MASKED_SECRET_LENGTH, foldCase, isDistinctiveSecret } from "../secret_masker"
import { serverHalf } from "./page_tracker"

/** The most text one frame may show and still be read: comparing more holds up the whole app. */
const MAX_TEXT_CHARS = 5_000_000

/** A frame's text, piece by piece: first what reads as running text, then what does not. */
export interface ShownText {
  readonly texts: readonly string[]
  /** Which entry each piece belongs to. An entry is what one element shows. */
  readonly owners: readonly number[]
  /** How many of the pieces read as running text. */
  readonly flow: number
}

/** Why what was found cannot be painted over with certainty. */
export type Uncoverable = "styled" | "zoomed" | "outside"

/** The same, with what stays in the page: how to paint over the entries. */
export interface ShownPage extends ShownText {
  readonly paint: (hits: readonly number[], mark: string) => Painted | Uncoverable
}

/** The elements painted over: how many, where they and their text are now, and how to take the mark off. */
export interface Painted {
  readonly count: number
  readonly places: () => string
  readonly clear: () => void
}

/** A value in the page, as Playwright's server half holds it. */
export interface PageHandle<T> {
  evaluate<R>(pageFunction: (value: T) => R): Promise<R>
  evaluateHandle<R, A>(pageFunction: (value: T, arg: A) => R, arg: A): Promise<PageHandle<R>>
  dispose(): void
}

/** The server half of a frame, as far as running in its utility world goes. */
interface ServerFrame {
  utilityContext(): Promise<{
    evaluateExpressionHandle(expression: string, options: { readonly isFunction: true }, arg: number): Promise<PageHandle<ShownPage>>
  }>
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
export async function findInFrame(frame: Frame, values: readonly string[]): Promise<{ shown: PageHandle<ShownPage>; hits: number[] }> {
  const context = await serverHalf<ServerFrame>(frame).utilityContext()
  const shown = await context.evaluateExpressionHandle(String(readShown), { isFunction: true }, MAX_TEXT_CHARS)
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
 * did not load, and generated `content`. Open shadow roots are read where their
 * slots put them. A closed shadow root cannot be reached from script, and a
 * child frame is a document of its own. Changes nothing until asked to paint.
 * Throws on more than `limit` characters of text.
 */
function readShown(limit: number): ShownPage {
  // A form field named like a property stands in for it on its form. So what
  // matters of an element is read past the object. A form's tag name does not:
  // no stand-in for it is a name looked for here.
  const through = <T>(prototype: object, name: string): ((of: object) => T) => {
    const { get } = Object.getOwnPropertyDescriptor(prototype, name)!
    return (of) => get!.call(of) as T
  }
  const typeOf = through<number>(Node.prototype, "nodeType")
  const childrenOf = through<NodeList>(Node.prototype, "childNodes")
  const parentOf = through<Node | null>(Node.prototype, "parentNode")
  const shadowOf = through<ShadowRoot | null>(Element.prototype, "shadowRoot")
  const slotOf = through<HTMLSlotElement | null>(Element.prototype, "assignedSlot")
  const widthOf = through<number>(Element.prototype, "clientWidth")
  const boxes = (element: Element): number => Element.prototype.getClientRects.call(element).length
  const rectOf = (element: Element): DOMRect => Element.prototype.getBoundingClientRect.call(element)
  /** The name of an HTML element, and "" for any other. By name, as a node made in another document is one too. */
  const tag = (element: Element): string => (element.namespaceURI === "http://www.w3.org/1999/xhtml" ? element.localName : "")
  /** What an element draws inside it: its shadow tree, what its slot takes, or its own nodes. */
  const drawn = (element: Element): Node[] => {
    const assigned = tag(element) === "slot" ? (element as HTMLSlotElement).assignedNodes() : []
    return assigned.length > 0 ? assigned : Array.from(childrenOf(shadowOf(element) ?? element))
  }

  const elements: Element[] = []
  const generated: boolean[] = []
  const texts: string[] = []
  const owners: number[] = []
  const aside: Array<[string, number]> = []
  let size = 0
  const entry = (element: Element, isGenerated = false): number => {
    generated.push(isGenerated)
    return elements.push(element) - 1
  }
  const add = (text: string, owner: number, running: boolean): void => {
    if (text === "") return
    size += text.length
    if (size > limit) throw new Error("the page shows too much text to read")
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
  /** The strings of a computed `content`, unescaped. The browser has put what `attr()` names among them. */
  const contentOf = (content: string): string =>
    Array.from(content.matchAll(/"((?:\\.|[^"\\])*)"/g), ([, quoted]) =>
      quoted!.replace(/\\(?:([0-9a-f]{1,6}) ?|(.))/gi, (_, hex: string | undefined, char: string) =>
        hex === undefined ? char : String.fromCodePoint(Number.parseInt(hex, 16)),
      ),
    ).join("")

  /** One element being read: whether it is in the page, whether its text reads as running text, and its entry. */
  interface At {
    readonly element: Element
    readonly style: CSSStyleDeclaration
    readonly inPage: boolean
    readonly running: boolean
    readonly own: () => number
  }
  const visit = (element: Element, style: CSSStyleDeclaration, parent: () => number, rendered: boolean): At => {
    const inPage = rendered && style.display !== "none"
    let made: number | undefined
    // An element in the page with no box of its own, as `display: contents` leaves it, is painted through the one around it.
    const own = (): number => (made ??= inPage && boxes(element) === 0 ? parent() : entry(element))
    return { element, style, inPage, running: inPage && style.visibility === "visible", own }
  }
  /** One piece of text, and as `text-transform` shows it. */
  const read = ({ element, style }: At, text: string, owner: number, running: boolean): void => {
    add(text, owner, running)
    if (style.textTransform !== "none" && text.trim() !== "") add(cased(text, style.textTransform), entry(element), false)
  }
  const pseudo = (at: At, name: "::before" | "::after", already: string): void => {
    const style = getComputedStyle(at.element, name)
    const text = contentOf(style.content)
    // Firefox draws the label of a group and the alt text of a missing image this way, and both are read already.
    if (text === "" || style.display === "none" || text.replaceAll("\u200b", "") === already) return
    // Generated text can be drawn anywhere and script cannot ask where, so its entry is never painted.
    add(text, entry(at.element, true), at.running && style.visibility === "visible")
    if (style.textTransform !== "none") add(cased(text, style.textTransform), entry(at.element, true), false)
  }
  const field = (at: At, element: HTMLInputElement | HTMLTextAreaElement): void => {
    read(at, element.value, at.own(), at.running)
    if (element.value === "") read(at, element.placeholder, at.own(), at.running)
    if (element.type === "image") read(at, (element as HTMLInputElement).alt, at.own(), at.running)
  }
  const inside = (at: At): void => {
    const { element, inPage } = at
    const name = tag(element)
    const alt = name === "img" ? (element as HTMLImageElement).alt : ""
    if (name === "img" && (!(element as HTMLImageElement).complete || (element as HTMLImageElement).naturalWidth === 0)) {
      read(at, alt, at.own(), at.running)
    }
    const already = name === "optgroup" ? (element as HTMLOptGroupElement).label : alt
    if (inPage) pseudo(at, "::before", already)
    for (const node of drawn(element)) {
      if (typeOf(node) === Node.ELEMENT_NODE) walk(node as Element, at.own, inPage)
      else if (typeOf(node) === Node.TEXT_NODE) read(at, (node as Text).data, at.own(), at.running)
    }
    if (inPage) pseudo(at, "::after", already)
  }
  /** The list's box shows the chosen option. An open list draws each option in a box of its own too. */
  const option = (at: At, element: HTMLOptionElement, list: HTMLSelectElement): void => {
    const shown = list.multiple || list.size > 1 || element.selected
    read(at, element.label, entry(list), at.running && shown)
    if (boxes(element) > 0) inside(at)
    else if (element.text !== element.label) add(element.textContent ?? "", entry(list), false)
  }
  const walk = (element: Element, parent: () => number, rendered: boolean): void => {
    const style = getComputedStyle(element)
    const name = tag(element)
    // Not text on the page, unless a style shows it. Reading it would cost time, and footage for nothing.
    if (style.display === "none" && (name === "script" || name === "style" || name === "noscript")) return
    const at = visit(element, style, parent, rendered)
    if (name === "input" || name === "textarea") return field(at, element as HTMLInputElement)
    if (name === "optgroup") add((element as HTMLOptGroupElement).label, at.own(), false)
    const list = name === "option" ? element.closest("select") : null
    if (list === null) inside(at)
    else option(at, element as HTMLOptionElement, list as HTMLSelectElement)
  }

  // A page may have no body, whatever the type says.
  const body = document.body as HTMLElement | null
  if (body !== null) {
    let top: number | undefined
    walk(body, () => (top ??= entry(document.documentElement)), true)
  }
  const flow = texts.length
  for (const [text, owner] of aside) {
    texts.push(text)
    owners.push(owner)
  }

  /** Where the element's own text is drawn. */
  const textRects = (element: Element): DOMRect[] => {
    const rects: DOMRect[] = []
    const range = document.createRange()
    const visitNode = (node: Node): void => {
      if (typeOf(node) === Node.TEXT_NODE) {
        // Without the spaces at either end: kept ones reach past the box and show nothing.
        const first = (node as Text).data.search(/\S/)
        if (first < 0) return
        range.setStart(node, first)
        range.setEnd(node, (node as Text).data.trimEnd().length)
        for (const rect of Array.from(range.getClientRects())) rects.push(rect)
      } else if (typeOf(node) === Node.ELEMENT_NODE && boxes(node as Element) === 0) drawn(node as Element).forEach(visitNode)
    }
    drawn(element).forEach(visitNode)
    return rects
  }
  const holds = (target: Element, rects: readonly DOMRect[]): boolean => {
    const box = rectOf(target)
    return rects.every((rect) => {
      // A tight line height lets letters reach a little above and below their box.
      const slack = rect.height / 4
      // What reaches past the window's right or lower edge is not in the picture.
      return (
        rect.left >= box.left - 1 &&
        Math.min(rect.right, innerWidth) <= box.right + 1 &&
        rect.top >= box.top - slack &&
        Math.min(rect.bottom, innerHeight) <= box.bottom + slack
      )
    })
  }
  const around = (element: Element): Element | null => {
    const parent = parentOf(element)
    if (parent === null) return null
    const up = typeOf(parent) === Node.ELEMENT_NODE ? (parent as Element) : ((parent as ShadowRoot).host ?? null)
    return slotOf(element) ?? up
  }
  /** Whether a box cuts off the text below it, given how far out of the flow that text was taken. */
  const cutsOff = (target: Element, escapes: string): boolean => {
    // The page's own overflow cuts at the window instead.
    if (target === document.body || target === document.documentElement || widthOf(target) === 0) return false
    const { overflowX, overflowY, position } = getComputedStyle(target)
    // `clip` can cut one axis alone, and can be told to reach past the box.
    if (/visible|clip/.test(overflowX + overflowY) || escapes === "fixed") return false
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
  /**
   * Whether a field draws dots and no text. Both browsers do so for a filled
   * password field, also against a style that asks for the text. An empty one
   * shows its placeholder.
   */
  const drawsDots = (element: Element): boolean =>
    tag(element) === "input" && (element as HTMLInputElement).type === "password" && (element as HTMLInputElement).value !== ""
  /**
   * Set `mark` on what has to be painted to cover the entries in `hits`. When
   * one cannot be covered with certainty, says why and marks nothing.
   */
  const paint = (hits: readonly number[], mark: string): Painted | Uncoverable => {
    const targets = new Set<Element>()
    const found = new Set<Element>()
    const dots = new Set<Element>()
    for (const hit of hits) {
      const element = elements[hit]!
      if (drawsDots(element)) {
        dots.add(element)
        continue
      }
      if (generated[hit] !== false) return "styled"
      const target = covering(element)
      if (target === null) return "outside"
      targets.add(target)
      found.add(element)
    }
    const zoomed = getComputedStyle(document.documentElement).zoom !== "1"
    // The paint is laid out inside the root, so a zoomed one puts it beside what it should cover.
    if (zoomed && targets.size > 0) return "zoomed"
    // Dots show no secret, so where they are does not matter. Their fields are marked
    // all the same: one the page turns into a text field before the picture stays covered.
    const marked = new Set([...targets, ...dots])
    for (const target of marked) Element.prototype.setAttribute.call(target, mark, "paint")
    let reads = 0
    return {
      count: marked.size,
      places: () => {
        const turned = Array.from(dots).filter((field) => !drawsDots(field))
        const rects = [
          ...Array.from(targets, rectOf),
          ...Array.from(found).flatMap((element) => [rectOf(element), ...textRects(element)]),
          ...turned.map(rectOf),
        ].map((rect) => `${rect.x} ${rect.y} ${rect.width} ${rect.height}`)
        // On a zoomed page the paint is beside a field that now shows text, so no two reads may agree.
        return [...rects, ...(zoomed ? turned.map(() => ++reads) : [])].join()
      },
      clear: () => {
        for (const target of marked) Element.prototype.removeAttribute.call(target, mark)
      },
    }
  }
  return { paint, texts, owners, flow }
}
