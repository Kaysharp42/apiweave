// fallow-ignore-file complexity -- the chooser runs in the page as one self-contained function, so its rules cannot be split over modules
// fallow-ignore-file code-duplication -- its object literals look like unrelated channel maps by coincidence
import { z } from "zod"
import type { BrowserContext, Locator, Page } from "playwright-core"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import { BrowserAriaRoleSchema, BrowserLocatorSchema } from "@shared/zod-schemas/BrowserLocatorSchema"
import { within } from "./capture"
import { recordMatcher, type RecordMatcher } from "./record_match"

const SEED_BUDGET_MS = 1_000
/** The most one choice may hold the page's event; past it the element counts as not identified. */
export const CHOOSE_BUDGET_MS = 500
/** A name or id, or a part of one, that a framework wrote: it changes with the page. */
export const GENERATED_NAME =
  /^(?:ctl\d+|j_id.*|_r_[0-9a-z]+_|«.*»|\d+)$|_r_[0-9a-z]+_|:r[0-9a-z]+:|«|[0-9a-f]{8}-[0-9a-f]{4}|\d{4,}|(?:^|[-_:.])\d+$|^(?:ember|ext-|yui|gwt-uid|dijit|radix|headlessui|mui-|mat-|cdk-|rc_|select2-|downshift|__BVID)|(?=[a-z]*\d)(?=\d*[a-z])[0-9a-f]{8,}/i
/** Where the page keeps the chooser, so a pick and a recording share one copy. */
const CHOOSER_KEY = "apiweave.recording.targetIdentity"

export interface ChooserArg {
  readonly key: string
  readonly budgetMs: number
  readonly roles: readonly string[]
  readonly generated: string
}

/**
 * In the frame: choose the locator of the element an event touched while that
 * event is still being handled, before the page can react to it.
 * Self-contained: helpers are object methods, so no bundler name helper is needed.
 */
export function installChooser(arg: ChooserArg, m: RecordMatcher): void {
  type Loc = Record<string, unknown>
  /** A locator, and every element it would find in `scope` (two are enough to know it is not alone). */
  interface Candidate { readonly locator: Loc; readonly find: (scope: ParentNode, limit?: number) => Element[] }
  interface Fact { readonly text: string; readonly column?: string | number; readonly kind: Durability; readonly alone: boolean; readonly common: boolean; readonly own: boolean; readonly owns: boolean; readonly from: Element }
  interface Row { readonly item: Element; readonly others: Element[]; readonly table: boolean }
  /** How long a text can be trusted to stay on the same record. Only `id` and `name` last. A `value` is a date or an amount, a `state` is bound to change, `moves` changes by itself. */
  type Durability = "id" | "name" | "value" | "state" | "moves"
  interface Engine { $$(selector: string): Element[]; ariaSnapshot(element: Element, options: object): string; readonly generateLocator?: unknown }

  /** The most it may take to say where an element is that could not be identified. */
  const PLACE_BUDGET_MS = 150
  const CONTROL =
    "button,a,input,select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=option],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=treeitem],[onclick]"
  const FIELD = "input:not([type=button i],[type=submit i],[type=reset i],[type=image i]),select,textarea"
  /** Holds what a person typed or chose. */
  const PRIVATE = "input:not([type=button i],[type=submit i],[type=reset i],[type=image i],[type=hidden i],[type=checkbox i],[type=radio i]),select,textarea,[contenteditable]:not([contenteditable=false i]),[role=textbox]"
  const NAMED: Record<string, string> = {
    form: "form", fieldset: "group", table: "table", dialog: "dialog", nav: "navigation", section: "region", aside: "complementary", article: "article", ul: "list", ol: "list",
  }
  const NAMED_ROLES = new Set(["group", "region", "form", "dialog", "alertdialog", "navigation", "tabpanel", "table", "grid", "list", "article", "complementary", "toolbar", "menu", "listbox", "radiogroup", "search"])
  const TAGS: Record<string, string> = {
    button: "button,input,summary", link: "a,area", textbox: "input,textarea", searchbox: "input", combobox: "select,input", listbox: "select", checkbox: "input", radio: "input", spinbutton: "input", slider: "input",
    heading: "h1,h2,h3,h4,h5,h6", cell: "td", columnheader: "th", rowheader: "th", row: "tr", img: "img,svg", listitem: "li", option: "option", list: "ul,ol,menu", table: "table", form: "form", group: "fieldset,details,optgroup",
    dialog: "dialog", navigation: "nav", region: "section", article: "article", complementary: "aside", main: "main", banner: "header", contentinfo: "footer", paragraph: "p",
  }
  const GENERATED = new RegExp(arg.generated, "i")
  const GENERATED_CLASS = /^(?:css|sc|jss|jsx|svelte|emotion)-|__(?=[\w-]*[A-Z\d])[\w-]{5,}$/
  const NOT_AN_ICON = /^(?:fa|icon|bi|mdi|ti|pi|ri)-(?:\d+x|lg|sm|xs|fw|spin|pulse|solid|regular|light|brands|icon|inverse|\d+)$/
  const MOVING =
    /\b(?:ago|yesterday|today|tomorrow|tonight|now|hier|aujourd'hui|demain|gestern|heute|morgen|ayer|hoy|ieri|oggi)\b|\b(?:il y a|vor|hace|in|dans|last|next)\s+(?:\d+|an?|one|une?|einem?|einer)\s|^\d+\s?(?:s|sec|m|min|mins|h|hr|hrs|d|w|wk|mo|y|yr)s?\.?$|^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/iu
  const DATE = /\b\d{4}[/.-]\d{1,2}[/.-]\d{1,2}\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b|(?<!\p{L}\s?)\b\d{1,2}\.\d{1,2}\.\d{2}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2}\b|\b\d{1,2}:\d{2}\b|\b\d{1,2}\.?\s+\p{L}{3,9}\.?,?\s+\d{4}\b|\b\p{L}{3,9}\.?\s+\d{1,2},?\s+\d{4}\b|^\d{1,2}\.?\s+\p{Lu}\p{L}{2,8}\.?$|^\d{1,2}\.(?:(?:0[1-9]|1[0-2])\.?|[1-9]\.)$|^\d{1,2}\/\d{1,2}$/u
  const AMOUNT = /^[^\p{L}\d]*\d[\d\s.,'’]*\s*(?:%|\p{Sc}|\p{L}{1,4})?\.?$|\p{Sc}\s*\d|\d\s*\p{Sc}|\b(?:usd|eur|gbp|rs|chf|inr|jpy|cad|aud)\b\.?\s*\d|\d\s*(?:usd|eur|gbp|chf|inr|jpy|cad|aud)\b|^\d[\d.,]*k?\s+\p{L}+$/iu
  const COUNT = /^\(?\d{1,3}\)?$|^\d{1,3}\s\p{Ll}/u
  /** Says which part of a list is shown, such as `1 - 10 sur 312` or `Page 2 of 14`: it is about the list, not about a record, and changes with it. */
  const PAGER = /^\D{0,40}\d[\d\s.,]*(?:-|–|—|to|à|a|al|bis)\s*\d[\d\s.,]*(?:of|sur|von|de|di|\/)\s*\d[\d\s.,]*\D{0,30}$|^page\s+\d+\s*(?:of|sur|von|de|di|\/)\s*\d+$/iu
  const STATUS =
    /^(?:new|open(?:ed)?|closed?|paid|unpaid|due|overdue|pending|waiting|draft|sent|shipped|delivered|cancell?ed|refunded|active|inactive|enabled|disabled|online|offline|done|todo|to do|doing|in progress|in review|blocked|completed?|failed|passed|success|error|warning|ok|yes|no|on|off|none|n\/a|approved|rejected|confirmed|processing|archived|published|unpublished|available|unavailable|in stock|out of stock|sold out|locked|unlocked|running|stopped|queued|ready|expired|valid|invalid|low|medium|high|critical|latest|beta|sale|free|busy|away)$/i
  const STATE_COLUMN =
    /status|state|\bstat|stav|état|etat|estado|stato|zustand|updated|modified|changed|seen|\blast\b|activity|\bage\b|rank|position|score|points|stock|progress|votes|views|replies|channel|priority/i
  const VALUE_COLUMN = /\btime\b|\bwhen\b|\bdate\b|\bdue\b|count|qty|quantity|total|amount|price|cost|balance|size/i
  const NUMBER_IS_ID = /\b(?:id|no|nr|num|number|ref|reference|code|order|invoice|ticket|sku|isbn|key|account)\b|#|n°|nº/i
  /** Says the text under it, or after it, is the record's own number, not one of a customer or parent it belongs to. */
  const OWN_ID = /^(?:(?:order|invoice|ticket|issue|case|request|booking|reservation|contract|quote|shipment|job|build|version|release|isbn|sku|commande|facture|bestellung|auftrag|rechnung|pedido|factura|ordine|fattura)\s*)?(?:id|no\.?|nr\.?|number|ref\.?|reference|code|key|#|n°|nº)?$/i
  /** A value under, or a text with, one of these words may be a secret. */
  const SECRET = /\b(?:pass(?:word|code|phrase)?|passwort|kennwort|mot de passe|contraseña|secret|token|api[ _-]?key|private[ _-]?key|access[ _-]?key|pin|otp|cvv|cvc|(?:recovery|backup|verification|security|login|one[- ]time)[ _-]codes?)\b/i
  const LABEL = new RegExp(`(?:${SECRET.source})\\s*:?$`, "i")
  const KEY = /(?:^|[^a-z])(?:sk|pk|rk|gh[a-z]|glpat|xox[a-z]|whsec|akia|asia|aiza|eyj)[-_]?[a-z0-9_-]{8,}/i
  /** A code after its word, and keys written in groups: `k7f2-99ab`, `jbsw y3dp ehpk 3pxp`. */
  const CODE = /\b(?:code|código|codice)\b\D{0,5}\d{4,8}\b|\b(?:(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{4,8}(?:-|\b)){2,}|\b(?=(?:[a-z2-7]{4} ){0,3}[a-z]{0,3}[2-7])[a-z2-7]{4}(?: [a-z2-7]{4}){3,}\b/i
  /** The path of a link that lets its holder in: what follows is a secret. */
  const ONE_TIME = /(?:^|[/_-])(?:reset|verify|verification|confirm|confirmation|invite|invitation|activate|activation|token|auth|magic|unsubscribe|password|share|join|otp|sso)(?=[/?_-]|$)/i
  const HAS_ID = /(?=[\w.-]*\d)(?=[\w.-]*[a-z])[\w-]+(?:[._-][\w-]+)*/i
  /** Repeated, but parts of one text or table, never records. */
  const NOT_A_RECORD = "p,h1,h2,h3,h4,h5,h6,sup,sub,td,th,tbody,thead,tfoot,dt,dd,label,summary,legend,caption,svg,svg *"
  const LONE = "li,article,details,tr,[role=row],[role=listitem],dialog,[role=dialog],[role=alertdialog]"
  const ITEM_CLASS = /(?:^|[-_])(?:card|item|entry|record|result|tile|task|ticket|order|message|post|notification|row)$/i
  const LIST_CLASS = /(?:^|[-_])(?:list|items|cards|entries|results|orders|tasks|messages|rows|feed|queue|inbox)$/i
  const LANDMARK = "footer,header,nav,main,aside"
  const PLAIN_PARAMETER = /^(?:\w+_)?(?:id|page|p|item|no|num|cat|category|tab|section|lang|sort|type|view|goto|how)$/i

  /** Records with a text left out only for its shape, which may have been their name. */
  const unsure = new WeakSet<Element>()
  const h = {
    /** The page text around what one run may store, for the check in main only. */
    around: [] as string[],
    deadline: 0,
    ticks: 0,
    shadows: [] as ShadowRoot[],
    /** Called in every loop that can grow with the page. */
    tick(): void {
      if ((++h.ticks & 31) === 0 && performance.now() > h.deadline) throw new Error("budget")
    },
    /** Keep the text a few parents up from `of`, which may be only one piece of what the page shows there. */
    surround(of: Element): void {
      let at = h.parent(of)
      if (at === null || h.around.length >= 16) return
      for (let level = 1, up = h.parent(at); level < 3 && up !== null && (up.textContent ?? "").length <= 2_000; level++, up = h.parent(at)) at = up
      const text = (at.textContent ?? "").slice(0, 2_000)
      if (!h.around.includes(text)) h.around.push(text)
    },
    /** Playwright's engine. A page with a `playwright` of its own (Playwright then leaves it alone) has none, so nothing is identified there. */
    pw(): Engine {
      const engine = (globalThis as unknown as { playwright?: Engine }).playwright
      if (typeof engine?.$$ !== "function" || typeof engine.ariaSnapshot !== "function" || typeof engine.generateLocator !== "function") throw new Error("no engine")
      return engine
    },
    usable(text: string): boolean {
      return text !== "" && text.length <= 200 && !h.secret(text)
    },
    /** Whether `text` looks like a key, a token or a code that opens something. Such a text is never stored. A short hash, as of a commit, is a name. */
    secret(text: string): boolean {
      return KEY.test(text) || CODE.test(text.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "")) || /:\/\/[^\s/@:]*:[^\s/@]+@/.test(text) || h.random(text.replace(/\b[0-9a-f]{7,12}\b/g, "")) || (SECRET.test(text) && /\d{3}|(?=\S*\d)\S{5}/.test(text))
    },
    quote(value: string): string {
      return `"${value.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}"`
    },
    parent(element: Element): Element | null {
      if (element.parentElement !== null) return element.parentElement
      const root = element.getRootNode()
      return root instanceof ShadowRoot ? root.host : null
    },
    inside(outer: Element, inner: Element): boolean {
      for (let up: Element | null = inner; up !== null; up = h.parent(up)) if (up === outer) return true
      return false
    },
    /** `querySelectorAll` that also looks in open shadow roots, as a run does. */
    query(scope: ParentNode, selector: string): Element[] {
      const found = Array.from(scope.querySelectorAll(selector))
      const own = scope instanceof Element ? scope.shadowRoot : null
      for (const root of h.shadows)
        if (scope === document || root === own || (scope instanceof Element && h.inside(scope, root.host))) found.push(...Array.from(root.querySelectorAll(selector)))
      return found
    },
    hidden(element: Element): boolean {
      return typeof element.checkVisibility === "function" ? !element.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions) : element.getClientRects().length === 0
    },
    /** Whether `element`'s own words can hold something a person typed or chose. */
    isPrivate(element: Element): boolean {
      return element.matches(PRIVATE) || element.querySelector(PRIVATE) !== null || (element instanceof HTMLElement && element.isContentEditable)
    },
    /** Random-looking, as a token in an id or address is: letters and digits that change kind almost every character, or small letters nobody could say. */
    random(value: string): boolean {
      if ((value.match(/(?<![A-Za-z])[a-z]{12,}(?![A-Za-z])/g) ?? []).some((word) => /[^aeiouy]{6}/.test(word) && (word.match(/[aeiouy]/g) ?? []).length < word.length / 4)) return true
      return (value.match(/[A-Za-z0-9]{10,}/g) ?? []).some((word) => word.length / (word.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g) ?? [""]).length < 2.3)
    },
    generated(value: string): boolean {
      return GENERATED.test(value) || h.random(value)
    },
    /** The role and name a run would compute, or null; the name is empty when it may hold what a person typed. */
    roleAndName(element: Element): { role: string; name: string } | null {
      let line = (h.pw().ariaSnapshot(element, { mode: "default", depth: 1 }).split("\n", 1)[0] ?? "").replace(/^-\s+/, "")
      if (line.startsWith("'")) line = line.slice(1, line.lastIndexOf("'")).replace(/''/g, "'")
      const match = /^([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line)
      if (match === null || !arg.roles.includes(match[1]!)) return null
      // An image button with no text of its own is announced as "Submit", which names every other one too.
      if (element.matches("input[type=image i]:not([alt]:not([alt='']),[title],[aria-label],[aria-labelledby])") || !h.nameIsPublic(element)) return { role: match[1]!, name: "" }
      try {
        return { role: match[1]!, name: m.clean(JSON.parse(`"${match[2] ?? ""}"`) as string) }
      } catch {
        return null
      }
    },
    /** Whether none of the elements a name is made of holds a field other than `element` itself. */
    nameIsPublic(element: Element): boolean {
      const root = element.getRootNode() as Document | ShadowRoot
      const by = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => (id === "" ? [] : [root.getElementById(id)]))
      const labels = "labels" in element && element.labels instanceof NodeList ? Array.from(element.labels as NodeListOf<Element>) : []
      const clean = (source: Element | null): boolean =>
        source === null || (source === element ? !h.isPrivate(element) : ![...(source.matches(PRIVATE) ? [source] : []), ...Array.from(source.querySelectorAll(PRIVATE))].some((field) => field !== element))
      if (by.length > 0) return by.every(clean)
      if (m.clean(element.getAttribute("aria-label")) !== "") return true
      if (element.matches("input,select,textarea")) return labels.every(clean)
      return !h.isPrivate(element)
    },
    /** A container's name from its own label, caption, legend or summary. Its accessibility tree is never read: a big table's takes seconds. */
    containerName(element: Element): string {
      const root = element.getRootNode() as Document | ShadowRoot
      const by = element.getAttribute("aria-labelledby")
      const label = m.clean(element.getAttribute("aria-label"))
      if (by === null && label !== "") return label
      const inner = { table: "caption", fieldset: "legend", details: "summary" }[element.localName]
      const source = by !== null ? root.getElementById(by.trim()) : inner === undefined ? null : Array.from(element.children).find((child) => child.localName === inner)
      const plain = "b,i,em,strong,span,a"
      // Anything a screen reader would say differently from the text makes the name uncertain here.
      if (source == null || h.isPrivate(source) || source.querySelector(`*:not(${plain}),[aria-label],[aria-labelledby],[aria-hidden],[hidden],[title]`) !== null || source.matches("[aria-label],[title]") || h.hidden(source)) return ""
      return m.clean(source.textContent)
    },
    letters(text: string): string {
      return (text.match(/[\p{L}\p{N}]+/gu) ?? []).join("").toLowerCase()
    },
    byRole(role: string, name: string | null, element: Element): Candidate {
      const wanted = name === null ? "" : h.letters(name)
      const tags = `${TAGS[role] === undefined ? "" : `${TAGS[role]},`}[role=${role}]${TAGS[role] === undefined && !element.hasAttribute("role") ? `,${element.localName}` : ""}`
      const could = (other: Element): boolean => {
        if (name === null || wanted === "" || other.hasAttribute("aria-labelledby") || other.matches("input,select,textarea,fieldset,table")) return true
        const label = other.getAttribute("aria-label")
        if (label !== null && label.trim() !== "") return h.letters(label) === wanted
        const text = other.textContent ?? ""
        if (text.length > 5_000) return h.letters(text.slice(0, 1_000)).startsWith(wanted.slice(0, 20))
        // A name can also hold words a style adds after the text.
        const letters = h.letters(text)
        return letters.includes(wanted) || wanted.includes(letters) || other.querySelector("[aria-label],[aria-labelledby],[alt],title") !== null || other.hasAttribute("title")
      }
      return {
        locator: { kind: "role", role, ...(name === null ? {} : { name, exact: true }) },
        find: (scope, limit = 2) => {
          const found: Element[] = []
          for (const other of h.query(scope, tags)) {
            h.tick()
            if (other !== element && (!could(other) || h.hidden(other))) continue
            const aria = h.roleAndName(other)
            // A name that may hold typed text still counts as another match; it is never stored.
            if (aria?.role === role && (name === null || aria.name === name)) found.push(other)
            if (found.length >= limit) break
          }
          return found
        },
      }
    },
    byText(text: string): Candidate {
      const starts = (part: string): boolean => text.startsWith(part)
      const bounded = (element: Node, limit: number): string => {
        let all = ""
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node !== null && all.length <= limit; node = walker.nextNode()) all += node.nodeValue ?? ""
        return m.clean(all.length > limit ? all.slice(0, limit) : all)
      }
      return {
        locator: { kind: "text", value: text, exact: true },
        find: (scope, limit = 2) => {
          const found = new Set<Element>()
          for (const root of [scope, ...h.shadows.filter((shadow) => scope === document || (scope instanceof Element && h.inside(scope, shadow.host)))]) {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
            for (let node = walker.nextNode(); node !== null && found.size < limit; node = walker.nextNode()) {
              h.tick()
              const part = m.clean(node.nodeValue)
              if (part === "" || !starts(part)) continue
              for (let up = node.parentElement; up !== null && scope.contains(up); up = up.parentElement) {
                const all = bounded(up, text.length * 3 + 200)
                if (all === text && !up.matches("script,style,noscript")) found.add(up)
                if (all === text || !starts(all)) break
              }
            }
          }
          return [...found]
        },
      }
    },
    byAttribute(kind: "placeholder" | "alt" | "title", text: string): Candidate {
      return { locator: { kind, value: text, exact: true }, find: (scope) => h.query(scope, `[${kind}]`).filter((other) => other.getAttribute(kind) === text) }
    },
    byLabel(text: string): Candidate {
      return {
        locator: { kind: "label", value: text, exact: true },
        find: (scope) =>
          h.query(scope, "input,select,textarea,button,meter,output,progress,[aria-label],[aria-labelledby]").filter((other) => {
            h.tick()
            const root = other.getRootNode() as Document | ShadowRoot
            const by = other.getAttribute("aria-labelledby")
            if (by !== null) return by.split(/\s+/).some((id) => id !== "" && m.clean(root.getElementById(id)?.textContent) === text)
            const label = m.clean(other.getAttribute("aria-label"))
            if (label !== "") return label === text
            return "labels" in other && other.labels instanceof NodeList && Array.from(other.labels as NodeListOf<Element>).some((element) => m.clean(element.textContent) === text)
          }),
      }
    },
    byCss(value: string, scope_only = false): Candidate {
      return { locator: { kind: "css", value }, find: (scope) => (scope_only && scope === document ? [] : h.query(scope, value.replace(/^:scope/, scope === document ? ":root" : ":scope"))) }
    },
    /** A developer's own `name` or `id`, without the parts a framework generated: `[name$="$txtCustomer"]`. */
    attribute(element: Element, name: "name" | "id"): string | null {
      const value = element.getAttribute(name) ?? ""
      if (!h.usable(value)) return null
      const tag = name === "name" ? element.localName : ""
      const separators = /(?:^|_)ctl\d+(?:_|$)/.test(value) ? /[$:.[\]_]/ : /[$:.[\]]/
      let start = 0
      for (let index = 0, from = 0; index <= value.length; index++) {
        if (index < value.length && !separators.test(value[index]!)) continue
        if (index > from && h.generated(value.slice(from, index))) start = index
        from = index + 1
      }
      const kept = value.slice(start)
      if (!/[a-z]/i.test(kept) || (start === 0 && h.generated(kept))) return null
      return `${tag}[${name}${start === 0 ? "" : "$"}=${h.quote(kept)}]`
    },
    /** A link's own address, when it is plain: no scheme, script, session, token or free text. */
    address(element: Element): string | null {
      const href = element.localName === "a" ? (element.getAttribute("href") ?? "") : ""
      if (/^#[a-z][\w-]*$/i.test(href) && !h.generated(href.slice(1))) return `a[href=${h.quote(href)}]`
      const match = /^((?:https?:\/\/[\w.:-]+)?[\w./~+-]*)(?:\?([\w=&.-]*))?(#[\w-]*)?$/.exec(href)
      if (match === null || href.length > 200 || !/[a-z0-9]/i.test(match[1]! + (match[2] ?? ""))) return null
      if (ONE_TIME.test(match[1]!) && /\d{3}|[/=][\w-]{12,}/.test(href.replace(ONE_TIME, ""))) return null
      if (href.split(/[/?&=#]/).some((part) => h.random(part) || /[0-9a-fA-F]{16}|^(?=.*[a-z])(?=.*\d)(?=.*[A-Z])[\w-]{5,}$/.test(part))) return null
      const parameters = (match[2] ?? "").split("&").filter((part) => part !== "")
      if (parameters.some((part) => !PLAIN_PARAMETER.test(part.split("=")[0]!) || (part.split("=")[1] ?? "").length > 24)) return null
      return `a[href=${h.quote(href)}]`
    },
    /** What a nameless control shows: its picture's file, sprite, icon class or drawing. */
    icons(parts: readonly Element[]): string[] {
      const found: string[] = []
      for (const inner of parts.slice(0, 20)) {
        const src = inner.matches("img,input[type=image i]") ? (/^(?!data:)[^?#;]+\.(?:gif|png|jpe?g|svg|webp|ico)$/i.exec(inner.getAttribute("src") ?? "")?.[0] ?? null) : null
        const file = src?.slice(src.lastIndexOf("/") + 1) ?? ""
        if (src !== null && !h.generated(file.replace(/\.[a-z]+$/i, ""))) found.push(`${inner.localName}${file === src ? `[src=${h.quote(file)}]` : `[src$=${h.quote(`/${file}`)}]`}`)
        const sprite = inner.localName === "use" ? /#[\w-]+$/.exec(inner.getAttribute("href") ?? inner.getAttribute("xlink:href") ?? "")?.[0] : undefined
        if (sprite !== undefined) found.push(`use[${inner.hasAttribute("href") ? "href" : "*|href"}$=${h.quote(sprite)}]`)
        const testId = inner.getAttribute("data-testid")
        if (testId !== null && !h.generated(testId)) found.push(`[data-testid=${h.quote(testId)}]`)
        for (const token of Array.from(inner.classList))
          if (/^(?:fa|glyphicon|icon|bi|mdi|ti|pi|ri|lucide|octicon|anticon)-[a-z-]+$/.test(token) && !NOT_AN_ICON.test(token)) found.push(`${inner.localName}.${token}`)
        for (const token of Array.from(inner.classList)) if (/^[a-z][a-z-]+-icon$/.test(token)) found.push(`${inner.localName}.${token}`)
        const drawing = inner.localName === "path" ? (inner.getAttribute("d") ?? "") : ""
        if (/^[\w\s.,+-]{6,}$/.test(drawing)) found.push(drawing.length <= 80 ? `path[d=${h.quote(drawing)}]` : `path[d^=${h.quote(drawing.slice(0, 80))}]`)
      }
      return found
    },
    /** What a developer or the page calls a field, never what was typed in it. */
    fieldNames(field: Element): string[] {
      const placeholder = field.getAttribute("placeholder") ?? ""
      return [h.attribute(field, "name"), h.attribute(field, "id"), h.usable(placeholder) && m.clean(placeholder) !== "" ? `[placeholder=${h.quote(placeholder)}]` : null].filter((name) => name !== null)
    },
    /** What names the element itself, best first. */
    own(element: Element, textLast: boolean): Candidate[] {
      if (element === document.body || element === document.documentElement) return [h.byCss(element.localName)]
      const first: Candidate[] = []
      const words: Candidate[] = []
      const rest: Candidate[] = []
      const testId = element.getAttribute("data-testid") ?? ""
      if (h.usable(testId) && !h.generated(testId))
        first.push({ locator: { kind: "testId", value: testId }, find: (scope) => h.query(scope, `[data-testid=${h.quote(testId)}]`) })
      for (const name of ["data-test-id", "data-test", "data-qa", "data-cy"]) {
        const value = element.getAttribute(name) ?? ""
        if (h.usable(value) && !h.generated(value)) first.push(h.byCss(`[${name}=${h.quote(value)}]`))
      }
      const aria = h.roleAndName(element)
      if (aria !== null && h.usable(aria.name)) words.push(h.byRole(aria.role, aria.name, element))
      const labels = "labels" in element && element.labels instanceof NodeList ? Array.from(element.labels as NodeListOf<Element>) : []
      if (element.matches("input,select,textarea") || element.hasAttribute("aria-label"))
        for (const text of [...labels.filter((label) => !h.isPrivateBeside(label, element)).map((label) => m.clean(label.textContent)), m.clean(element.getAttribute("aria-label"))])
          if (h.usable(text)) words.push(h.byLabel(text))
      for (const kind of ["placeholder", "alt", "title"] as const) {
        // A run compares the attribute as written, so it is stored as written.
        const text = element.getAttribute(kind) ?? ""
        if (h.usable(text) && m.clean(text) !== "") words.push(h.byAttribute(kind, text))
      }
      if (!h.isPrivate(element)) {
        const text = m.clean(element.textContent)
        if (h.usable(text) && !element.matches("input")) words.push(h.byText(text))
      }
      const href = h.address(element)
      if (href !== null) rest.push(h.byCss(href))
      for (const name of ["name", "id"] as const) {
        if (name === "name" && !element.matches("button,input,select,textarea,form,fieldset,output,object")) continue
        const value = h.attribute(element, name)
        if (value !== null) rest.push(h.byCss(value))
      }
      if (aria === null || aria.name === "") {
        if (element.matches("input[type=image i]")) for (const src of h.icons([element])) rest.push(h.byCss(src))
        for (const icon of h.icons(Array.from(element.querySelectorAll("*")))) rest.push(h.byCss(`${element.localName}:has(${icon})`))
        const held = element.localName === "label" ? [] : h.fields(element)
        if (held.length === 1) for (const name of h.fieldNames(held[0]!)) rest.push(h.byCss(`${element.localName}:has(${name})`))
        if (element.localName === "label" && (element as HTMLLabelElement).control !== null) {
          const control = (element as HTMLLabelElement).control!
          for (const name of ["name", "id"] as const) {
            const value = h.attribute(control, name)
            if (value !== null) rest.push(h.byCss(element.contains(control) ? `label:has(${value})` : `label[for=${h.quote(control.id)}]`))
          }
        }
      }
      if (element.localName === "canvas") rest.push(h.byCss(element.localName))
      return textLast ? [...first, ...rest, ...words] : [...first, ...words, ...rest]
    },
    isPrivateBeside(label: Element, field: Element): boolean {
      return Array.from(label.querySelectorAll(PRIVATE)).some((other) => other !== field) || (field.matches("select,textarea") && label.contains(field))
    },
    /** How durable `text` is, judged by its shape and by what else its column (or slot) holds. */
    durability(text: string, header: string, others: readonly string[]): Durability {
      if (MOVING.test(text)) return "moves"
      if (!h.usable(text) || STATUS.test(text) || STATE_COLUMN.test(header)) return "state"
      if (VALUE_COLUMN.test(header) || DATE.test(text)) return "value"
      const digits = /^#?\d+$/.test(text)
      if (digits && NUMBER_IS_ID.test(header)) return "id"
      if (digits) return /^#\d+$/.test(text) || (text.length >= 5 && others.every((other) => /^\d+$/.test(other) && other.length === text.length)) ? "id" : "value"
      if (AMOUNT.test(text)) return "value"
      if (/^\S+@\S+\.\S+$/.test(text)) return "id"
      if (text.split(" ").length <= 4 && HAS_ID.test(text) && !text.split(" ").some((word) => /^\d+[a-z]{1,3}$/i.test(word))) return "id"
      return /\p{L}/u.test(text) ? "name" : "value"
    },
    lasts(kind: Durability): boolean {
      return kind === "id" || kind === "name"
    },
    /** Whether a lone element is a record by itself: a list may hold one item today. A plain part of a page is known by its heading only. */
    lone(item: Element): boolean {
      if (item.getElementsByTagName("*").length > 80 || item.querySelector("table,form,input:not([type=hidden i],[type=checkbox i],[type=radio i],[type=button i],[type=submit i]),select,textarea") !== null) return false
      if (item.matches(LONE)) return m.pieces(item).length <= 25
      const said = [item, h.parent(item)!].some((at, index) => Array.from(at.classList).some((token) => (index === 0 ? ITEM_CLASS : LIST_CLASS).test(token)))
      const pieces = m.pieces(item)
      return pieces.length > 0 && pieces.length <= 12 && (said || pieces.some(({ text }) => h.owns(text, "")))
    },
    /** Whether `text` is the record's own number, by its column's header or by its own first word. */
    owns(text: string, header: string): boolean {
      if (header !== "") return OWN_ID.test(header)
      const first = /^([\p{L}]+(?:\s+(?:id|no\.?|nr\.?|number|#))?)[\s:#]+\S*\d\S*$/iu.exec(text)?.[1]
      return first !== undefined && OWN_ID.test(first)
    },
    /** Whether `from` is, or is a piece of, a text in `item` that says which part of a list is shown. */
    pager(item: Element, from = item): boolean {
      for (let up: Element | null = from; up !== null && (up.textContent ?? "").length <= 400; up = h.parent(up)) {
        if (PAGER.test(m.clean(m.text(up)))) return true
        if (up === item) return false
      }
      return false
    },
    /** The record (table row, list item, card, dialog) the element belongs to. */
    record(element: Element, from = element): Row | null {
      for (let item = from, up = h.parent(item); up !== null && item !== document.body; item = up, up = h.parent(item)) {
        if (item.matches("tr,[role=row]") && (item !== from || from === element)) {
          const table = item.closest("table,[role=table],[role=grid],[role=treegrid]")
          if (table === null) return null
          // A header row is about its columns, not about a record.
          if (Array.from(item.children).every((cell) => !cell.matches("td,[role=cell],[role=gridcell],[role=rowheader]"))) return null
          const size = m.cells(item).length
          const others = Array.from(table.querySelectorAll("tr,[role=row]")).filter((other) => {
            h.tick()
            return other !== item && other.closest("table,[role=table],[role=grid],[role=treegrid]") === table && !Array.from(other.children).every((cell) => cell.matches("th,[role=columnheader]") || !cell.matches("td,[role=cell],[role=gridcell],[role=rowheader]")) && m.cells(other).length === size
          })
          if ((size > 1 || m.headers(item).size > 1) && (others.length > 0 || m.headers(item).size > 0 || h.lone(item))) return { item, others: others.filter((other) => !h.hidden(other)), table: true }
          continue
        }
        if (item === element || (item === from && from !== element) || item.matches(NOT_A_RECORD) || h.pager(item)) continue
        const others = Array.from(up.children).filter((other) => {
          h.tick()
          return other !== item && h.alike(item, other)
        })
        if ((others.length > 0 && m.pieces(item).length <= 60) || h.lone(item)) return { item, others: others.filter((other) => !h.hidden(other)), table: false }
      }
      return null
    },
    /** Whether two siblings are records of one kind: same tag, and a shared class or the same parts. */
    alike(item: Element, other: Element): boolean {
      if (other.localName !== item.localName) return false
      if (item.matches("li,article,[role=listitem]") || item.localName.includes("-")) return true
      const parts = (of: Element): string => Array.from(of.children, (child) => child.localName).join(" ")
      // Columns of a layout share a class too, but not their parts.
      if (Array.from(item.classList).some((token) => other.classList.contains(token)))
        return item.className === other.className || parts(item) === parts(other) || item.firstElementChild?.localName === other.firstElementChild?.localName || item.lastElementChild?.localName === other.lastElementChild?.localName
      return item.classList.length === 0 && other.classList.length === 0 && (parts(item) === parts(other) || (item.children[0] !== undefined && item.children[0].localName === other.children[0]?.localName))
    },
    /** What the record shows besides the control itself, with how durable each text is. A place in the list and a secret are left out. */
    facts(row: Row, element: Element, isAction: boolean): Fact[] {
      const found: Fact[] = []
      const said = m.pieces(row.item)
      // A text right after `Password` and the like is its value, whatever its shape.
      const labelled = new Set(said.filter(({ text }, index) => index > 0 && LABEL.test(said[index - 1]!.text) && /^\S{5,}$/.test(text) && !/^\S+@\S+\.\S+$/.test(text)).map(({ from }) => from))
      const isBox = !row.table && !row.item.matches("li,article,[role=listitem]")
      const parts = row.table ? m.cells(row.item) : m.parts(row.item)
      const others = row.others.slice(0, 200).map((other) => (h.tick(), row.table ? m.cells(other) : m.parts(other)))
      // Cards have columns only when all have the same parts and no heading, whose card may gain a badge; else one text may stand anywhere in the card.
      const columns = row.table || (row.item.querySelector("h1,h2,h3,h4,h5,h6,[role=heading]") === null && parts.length > (others.length > 0 ? 1 : 2) && others.every((all) => all.length === parts.length))
      const headers = row.table ? m.headers(row.item) : new Map<number, string>()
      const place = row.others.filter((other) => (other.compareDocumentPosition(row.item) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).length
      for (const { cell, column } of columns ? parts : [{ cell: row.item, column: 0 }]) {
        h.tick()
        const header = headers.get(column) ?? ""
        const texts = (columns ? others.map((all) => all.filter((at) => at.column === column).map((at) => at.cell)) : row.others.slice(0, 200).map((other) => [other])).map((cells) => (h.tick(), new Set(cells.flatMap((at) => m.pieces(at).map((piece) => piece.text)))))
        const all = texts.flatMap((of) => [...of])
        for (const { text, from } of m.pieces(cell)) {
          if (h.pager(row.item, from)) continue
          const own = element.contains(from)
          if (!own && text.length <= 200 && h.secret(text) && !/\bcode\b/i.test(text) && !KEY.test(text) && !SECRET.test(text) && !SECRET.test(header) && !labelled.has(from)) unsure.add(row.item)
          if (!own && labelled.has(from)) unsure.add(row.item)
          if (from.closest("label")?.control === element || found.some((fact) => fact.text === text && fact.column === (columns ? column : undefined)) || !h.usable(text) || SECRET.test(header) || labelled.has(from) || (/^code$/i.test(header) && /^\d{6}$/.test(text)) || h.hidden(from)) continue
          const kind = h.durability(text, header, all)
          if (own && (isAction || !h.lasts(kind))) continue
          const same = texts.filter((of) => of.has(text)).length
          // What every record shows says nothing about this one, only which list this is.
          const common = texts.length > 0 && same === texts.length
          if ((common && !h.lasts(kind) && !DATE.test(text)) || h.counts(text, place, texts)) continue
          // A box, such as a tile or a dialog, is not known by a count in it, nor one alone on its page by an amount or a date.
          if (isBox && (COUNT.test(text) || (row.others.length === 0 && !h.lasts(kind)))) continue
          found.push({ text, from, kind, common, own, owns: h.owns(text, header), alone: same === 0, ...(columns ? { column: headers.get(column) ?? column } : {}) })
        }
      }
      return found
    },
    /** Whether the record shows any text beside the control, even one that cannot be stored. */
    shows(item: Element, element: Element): boolean {
      return m.pieces(item).some(({ from }) => !element.contains(from) && from.closest("label")?.control !== element && !h.hidden(from))
    },
    /** Whether `text` is only the record's place: 1, 2, 3 down the list, up it, or on from an earlier page. */
    counts(text: string, place: number, texts: readonly ReadonlySet<string>[]): boolean {
      const number = (of: string): number => Number(/^(?:#|no\.?\s?)?(\d{1,5})[.)]?$/i.exec(of)?.[1] ?? Number.NaN)
      const value = number(text)
      const size = texts.length + 1
      if (Number.isNaN(value)) return false
      const every = (at: (index: number) => number): boolean => value === at(place) && texts.every((of, index) => [...of].some((other) => number(other) === at(index < place ? index : index + 1)))
      const before = value - place - 1
      return (before >= 0 && before <= 500 && (before === 0 || (size >= 10 && before % size === 0)) && every((index) => before + index + 1)) || (texts.length > 0 && every((index) => size - index))
    },
    /** Whether the "record" is a whole part of the page, such as a section with a table in it: its texts then say little about one control. */
    isRegion(row: Row): boolean {
      return !row.table && (row.item.querySelector("table,form,[role=grid],[role=treegrid],li li") !== null || row.item.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]").length > 1 || m.pieces(row.item).length > 25)
    },
    /**
     * The texts a run must find together, at most four. What the page gives no
     * reason to trust makes this stricter, never looser. Only the record's own
     * number is enough by itself. Any other text may belong to several records
     * (a customer, a city), so dates and amounts are stored too, and beside a
     * single lasting text even a status. Null when nothing lasting is left, or
     * nothing stands beside a single one but a passing time.
     */
    evidence(row: Row, facts: readonly Fact[]): Fact[] | null {
      const rank = (fact: Fact): number => (fact.own ? 4 : 0) + (fact.alone ? 0 : 2) + (fact.kind === "id" ? 0 : 1)
      const chosen: Fact[] = []
      let left = row.others
      const free = (fact: Fact): boolean => !chosen.some((other) => other.from.contains(fact.from) || fact.from.contains(other.from))
      const same = (fact: Fact): Element[] => (fact.alone ? [] : left.filter((other) => (h.tick(), m.holds(other, fact))))
      const lasting = facts.filter((fact) => h.lasts(fact.kind) && !fact.common).sort((a, b) => rank(a) - rank(b) || (a.kind === "id" && b.kind === "id" && a.from === b.from ? a.text.length - b.text.length : 0))
      const take = (fact: Fact): void => {
        left = same(fact)
        chosen.push(fact)
      }
      while (left.length > 0 && chosen.length < 4) {
        const best = lasting.filter(free).slice(0, 12).map((fact) => ({ fact, count: same(fact).length })).sort((a, b) => a.count - b.count)[0]
        if (best === undefined || best.count === left.length) return null
        take(best.fact)
      }
      if (left.length > 0) return null
      const count = (): number => chosen.filter((fact) => !fact.own).length
      for (const fact of lasting) if (chosen.length < 4 && free(fact) && (fact.alone || count() < 2)) take(fact)
      if (chosen.length === 0) return null
      if (count() === 0) return chosen
      if (chosen.some((fact) => fact.owns && fact.alone && fact.kind === "id")) {
        // An order number may stand in a table of payments: there the date says which payment.
        for (const fact of facts) if (chosen.length < 4 && fact.kind === "value" && DATE.test(fact.text) && free(fact)) chosen.push(fact)
        return chosen
      }
      // Decided: a record known only by a name fails when the price, status or date beside it changed.
      if (count() < 2 && unsure.has(row.item) && !facts.some((fact) => fact.kind === "value" && DATE.test(fact.text))) return null
      const extra = facts.filter((fact) => fact.kind === "value" || (count() < 2 && fact.kind === "state")).sort((a, b) => Number(b.kind === "value") - Number(a.kind === "value"))
      if (count() < 2 && extra.length === 0 && facts.some((fact) => fact.kind === "moves")) return null
      if (chosen.length === 4 && extra.length > 0) chosen.pop()
      for (const fact of [...extra, ...facts.filter((other) => other.common && h.lasts(other.kind))]) if (chosen.length < 4 && free(fact)) chosen.push(fact)
      return chosen
    },
    /** Locators for the record's own element, without what it shows. */
    containers(row: Row, chosen: readonly Fact[]): Loc[] {
      const { item, others } = row
      for (const { from } of chosen) h.surround(from)
      const has = { has: chosen.map(({ text, column }) => (column === undefined ? { text } : { text, column })) }
      if (row.table) {
        // A layout table's row, or one with another role, is no row to a run's role lookup.
        const isRow = (item.getAttribute("role") ?? "row") === "row" && item.closest("table")?.parentElement?.closest("table") == null
        return [...(isRow ? [{ kind: "role", role: "row", ...has }] : []), ...(item.localName === "tr" ? [{ kind: "css", value: "tr:not(:has(tr))", ...has }] : [])]
      }
      if (item.matches("dialog,[role=dialog],[role=alertdialog]")) {
        const name = h.containerName(item)
        const named = item.getAttribute("role") ?? "dialog"
        return [{ ...(h.usable(name) ? { kind: "role", role: named, name, exact: true } : { kind: "css", value: item.hasAttribute("role") ? `[role=${named}]` : "dialog" }), ...has }]
      }
      const role = h.roleAndName(item)?.role
      const key = chosen[0]!.from
      const path: string[] = []
      for (let at: Element | null = key; at !== null && at !== item; at = h.parent(at)) path.unshift(at.localName)
      const classes = Array.from(item.classList).filter((token) => /^[a-z][\w-]*$/i.test(token) && !h.generated(token) && !GENERATED_CLASS.test(token) && (others.length === 0 || others.some((other) => other.classList.contains(token))))
      return [
        ...(role === "listitem" || role === "article" ? [{ kind: "role", role, ...has }] : []),
        ...(classes.length > 1 ? [{ kind: "css", value: `${item.localName}.${classes.slice(0, 4).join(".")}`, ...has }] : []),
        ...classes.slice(0, 3).map((token) => ({ kind: "css", value: `${item.localName}.${token}`, ...has })),
        ...(item.localName.includes("-") ? [{ kind: "css", value: item.localName, ...has }] : []),
        ...(path.length > 0 && path.length <= 4 ? [{ kind: "css", value: `${item.localName}:has(> ${path.join(" > ")})`, ...has }] : []),
        ...(path.length === 0 ? [{ kind: "css", value: item.localName, ...has }] : []),
      ]
    },
    /** Every element the container locator finds in `scope`. */
    findContainer(locator: Loc, scope: ParentNode, item: Element): Element[] {
      const has = (locator["has"] ?? []) as { text: string; column?: string | number }[]
      const list =
        locator["kind"] === "role" ? h.query(scope, `${TAGS[String(locator["role"])] ?? item.localName},[role=${String(locator["role"])}]`).filter((other) => other.localName !== "tr" || !/^(?:none|presentation)$/.test(other.closest("table")?.getAttribute("role") ?? "")) : h.query(scope, String(locator["value"]))
      return list.filter((other) => (h.tick(), has.every((fact) => m.holds(other, fact)) && (locator["name"] === undefined || h.containerName(other) === locator["name"]) && !(locator["kind"] === "role" && h.hidden(other))))
    },
    /** Parents with an identity of their own, innermost first. */
    named(element: Element): { readonly locator: Loc; readonly at: Element }[] {
      const all: { readonly locator: Loc; readonly at: Element }[] = []
      for (let up = h.parent(element); up !== null && up !== document.body && all.length < 8; up = h.parent(up)) {
        h.tick()
        const at = up
        const role = up.getAttribute("role") ?? NAMED[up.localName]
        if (role !== undefined && NAMED_ROLES.has(role) && (up.hasAttribute("aria-label") || up.hasAttribute("aria-labelledby") || up.matches("fieldset,table,details"))) {
          const name = h.containerName(up)
          if (arg.roles.includes(role) && h.usable(name)) all.push({ at, locator: { kind: "role", role, name, exact: true } })
        }
        const testId = up.getAttribute("data-testid") ?? ""
        if (h.usable(testId) && !h.generated(testId)) all.push({ at, locator: { kind: "testId", value: testId } })
        if (up.matches("form,fieldset")) {
          const name = h.attribute(up, "name")
          if (name !== null) all.push({ at, locator: { kind: "css", value: name } })
        }
        const id = h.attribute(up, "id")
        if (id !== null) all.push({ at, locator: { kind: "css", value: id } })
        if (up.matches("table,[role=grid],[role=treegrid],[role=table]")) {
          const heading = h.under(up)
          if (heading !== null) all.push({ at, locator: { kind: "css", value: up.hasAttribute("role") ? `[role=${up.getAttribute("role")!}]` : "table", under: heading } })
        }
        if (up.matches("form,fieldset,[role=tabpanel]")) {
          const field = Array.from(up.querySelectorAll("input:not([type=hidden i]),select,textarea")).map((other) => h.attribute(other, "name")).find((name) => name !== null)
          if (field !== undefined) all.push({ at, locator: { kind: "css", value: `${up.localName === "form" || up.localName === "fieldset" ? up.localName : "[role=tabpanel]"}:has(${field!})` } })
        }
      }
      return all
    },
    /** The fields in `scope` that a developer named for a person to use. */
    fields(scope: Element): Element[] {
      return Array.from(scope.querySelectorAll(FIELD)).filter((field) => !field.matches("[type=hidden i]"))
    },
    /** The smallest box around `element` that holds exactly one other field, by that field: a custom dropdown's button beside its own `select`. */
    fieldBox(element: Element): { readonly locator: Loc; readonly at: Element }[] {
      for (let up = h.parent(element), level = 0; up !== null && up !== document.body && level < 6; up = h.parent(up), level++) {
        h.tick()
        const at = up
        const fields = h.fields(at).filter((field) => field !== element)
        if (fields.length === 0) continue
        if (fields.length > 1) return []
        const path: string[] = []
        for (let step = h.parent(fields[0]!); step !== null && step !== at; step = h.parent(step)) path.unshift(step.localName)
        return h.fieldNames(fields[0]!).map((name) => ({ at, locator: { kind: "css", value: `${at.localName}:has(> ${[...path, name].join(" > ")})` } }))
      }
      return []
    },
    /** The heading a person would say `element` is under, when its words last. */
    under(element: Element): string | null {
      const heading = m.heading(element)
      if (heading === null || h.isPrivate(heading)) return null
      const text = m.clean(heading.textContent)
      h.surround(heading)
      return h.usable(text) && !/^\d|\(\s*\d/.test(text) && h.lasts(h.durability(text, "", [])) ? text : null
    },
    /** Parts of the page known by what they are: its header, its footer, its main part. */
    regions(element: Element): { readonly locator: Loc; readonly at: Element }[] {
      const all: { readonly locator: Loc; readonly at: Element }[] = []
      for (let up = h.parent(element); up !== null && up !== document.body; up = h.parent(up)) {
        const at = up
        if (up.matches(LANDMARK)) all.push({ at, locator: { kind: "css", value: up.localName } })
      }
      return all
    },
    /** Every element a parent's locator finds. */
    findNamed(named: { readonly locator: Loc; readonly at: Element }): Element[] {
      const { locator, at } = named
      const value = String(locator["value"] ?? "")
      if (locator["kind"] === "role") {
        const role = String(locator["role"])
        return h.query(document, `${TAGS[role] === undefined ? "" : `${TAGS[role]},`}[role=${role}]`).filter((other) => (h.tick(), h.containerName(other) === locator["name"] && !h.hidden(other)))
      }
      if (locator["kind"] === "testId") return h.query(document, `[data-testid=${h.quote(value)}]`)
      if (locator["under"] !== undefined) return h.query(document, value).filter((other) => (h.tick(), other === at || m.clean(m.heading(other)?.textContent) === locator["under"]))
      return h.query(document, value).filter((other) => ((locator["has"] ?? []) as { text: string }[]).every((fact) => other === at || m.holds(other, fact)))
    },
    only(found: readonly Element[], element: Element): boolean {
      return found.length === 1 && found[0] === element
    },
    choose(element: Element, textLast: boolean): Loc | null {
      h.shadows = []
      for (const roots: ParentNode[] = [document]; roots.length > 0; ) {
        const walker = document.createTreeWalker(roots.pop()! as unknown as Node, NodeFilter.SHOW_ELEMENT)
        for (let node = walker.nextNode() as Element | null; node !== null; node = walker.nextNode() as Element | null) {
          h.tick()
          if (node.shadowRoot !== null) {
            h.shadows.push(node.shadowRoot)
            roots.push(node.shadowRoot)
          }
        }
      }
      const own = h.own(element, textLast)
      const ownText = h.isPrivate(element) ? "" : m.clean(element.textContent)
      const unique = (list: readonly Candidate[]): Loc | null => list.find((candidate) => h.only(candidate.find(document), element))?.locator ?? null
      const href = h.address(element)
      const link = own.find((candidate) => candidate.locator["value"] === href)
      const role = h.roleAndName(element)?.role ?? ""
      const isField = element.matches(`${FIELD},[role=switch],[role=checkbox],[role=radio]`) || element.localName === "label"
      const bare: Candidate[] = isField && element.localName !== "label" && role !== "" ? [h.byRole(role, null, element)] : element.localName === "label" ? [h.byCss("label:has(input)")] : element.matches(FIELD) ? [h.byCss(`${element.localName}[type=${h.quote(element.getAttribute("type") ?? "text")}]`)] : []
      if (element.matches("a:has(img)")) bare.push(h.byCss("a:has(img)"))
      const inside = (scope: Element, base: Loc): Loc | null => {
        for (const candidate of [...own, ...bare]) if (h.only(candidate.find(scope), element)) return { ...candidate.locator, within: base }
        return null
      }
      /** The control inside a record known by `chosen`, or by a parent of its own when the page has more like it. */
      const inRecord = (row: Row, containers: readonly Loc[]): Loc | null => {
        const several = row.table && h.query(document, "table,[role=table],[role=grid],[role=treegrid]").length > 1
        const parents = h.named(row.item)
        for (const container of containers) {
          const alone = h.only(h.findContainer(container, document, row.item), row.item)
          if (alone && !several) return inside(row.item, container)
          for (const parent of parents) {
            if (!h.only(h.findNamed(parent), parent.at) || !h.only(h.findContainer(container, parent.at, row.item), row.item)) continue
            const found = inside(row.item, { ...container, within: parent.locator })
            if (found !== null) return found
          }
          if (alone) return inside(row.item, container)
        }
        return null
      }
      /** The control beside the one field of its box. Its own words come last: a dropdown's button shows the chosen option. */
      const besideField = (): Loc | null => {
        for (const box of h.fieldBox(element)) {
          if (!h.only(h.findNamed(box), box.at)) continue
          for (const candidate of [...(role === "" ? [] : [h.byRole(role, null, element)]), ...own]) if (h.only(candidate.find(box.at), element)) return { ...candidate.locator, within: box.locator }
        }
        return null
      }
      const isAction = element.matches("button,input,select,textarea,[role=button],label")
      // A tag or an avatar in a small box of its own belongs to the record around that box.
      let row = h.record(element)
      let facts = row === null ? [] : h.facts(row, element, isAction)
      while (row !== null && !row.table && !facts.some((fact) => !fact.own && !fact.common)) {
        const outer = h.record(element, row.item)
        if (outer === null) break
        const around = h.facts(outer, element, isAction)
        if (around.length === 0) break
        row = outer
        facts = around
      }
      let loose = false
      if (row !== null) {
        // The same address leads to the same place, whatever the record shows. Alone in its list, "/approve" says nothing.
        if (link !== undefined && (row.others.length > 0 || /\d/.test(href!)) && h.only(link.find(document), element)) return link.locator
        if (facts.length > 0 || h.shows(row.item, element)) {
          const form = isField && row.others.some((other) => other.querySelector(FIELD) !== null) && !(row.table && (m.headers(row.item).size > 0 || m.cells(row.item).length > 2))
          if (form) {
            const found = unique(own)
            if (found !== null) return found
          }
          const chosen = h.evidence(row, facts)
          if (chosen?.every((fact) => fact.own && fact.column === undefined) === true) {
            const found = unique(own)
            if (found !== null) return found
          }
          const found = chosen === null ? null : inRecord(row, h.containers(row, chosen))
          if (found !== null) return found
          if (link !== undefined)
            for (const parent of [...h.named(element), ...h.regions(element)])
              if (h.only(h.findNamed(parent), parent.at) && h.only(link.find(parent.at), element)) return { ...link.locator, within: parent.locator }
          // One of a form's parts, not a record: each holds a field of its own.
          const part = !row.table && row.others.some((other) => h.fields(other).length > 0) ? besideField() : null
          if (part !== null) return part
          // The record shows only things that change, so nothing says which record this is.
          // A calendar's day is no part of a record: it is found by its number, in its named table.
          const isDay = row.table && /^\d{1,2}$/.test(ownText) && h.roleAndName(element)?.name === ownText
          if (!isDay && !h.isRegion(row) && !row.item.matches("dialog,[role=dialog],[role=alertdialog]")) return null
          loose = true
        }
      }
      const parents = h.named(element)
      const dialog = element.closest("dialog,[role=dialog],[role=alertdialog]")
      const mustScope = dialog !== null || element.closest("[role=tabpanel]") !== null || loose
      const scoped = (list: readonly { readonly locator: Loc; readonly at: Element }[]): Loc | null => {
        for (const parent of list) if (h.only(h.findNamed(parent), parent.at)) {
          const found = inside(parent.at, parent.locator)
          if (found !== null) return found
        }
        return null
      }
      const under = h.under(element)
      const underHeading = (): Loc | null => {
        if (under === null) return null
        for (const candidate of own) {
          const all = candidate.find(document, 51)
          if (all.length <= 50 && h.only(all.filter((other) => m.clean(m.heading(other)?.textContent) === under), element)) return { ...candidate.locator, under }
        }
        return null
      }
      if (mustScope) {
        const found = scoped(dialog === null ? parents : parents.filter((parent) => parent.at === dialog))
        if (found !== null) return found
      }
      const ownName = own.length > 0 && link !== undefined && !h.lasts(h.durability(ownText, "", [])) ? [link, ...own] : own
      const alone = unique(ownName)
      // The heading above it is not stored: "Delivery address" and "Good morning, Ann" cannot be told apart.
      if (alone !== null) return alone
      const found = scoped(parents) ?? underHeading()
      if (found !== null) return found
      const region = scoped(h.regions(element))
      if (region !== null) return region
      const part = besideField()
      if (part !== null) return part
      // The page's only checkbox, or only text field, needs no name.
      if (own.length === 0 && isField) for (const candidate of bare) if (h.only(candidate.find(document), element)) return candidate.locator
      return null
    },
    run(element: Element, textLast = false): Loc | null {
      h.deadline = performance.now() + arg.budgetMs
      h.ticks = 0
      h.around = []
      try {
        // The element itself can be the piece: its own name or text is then what gets stored.
        h.surround(element)
        h.pw()
        return h.choose(element, textLast)
      } catch {
        return null
      }
    },
    /** What the element is, for a person who has to find it again. It never tells it apart, so no run uses it. */
    hint(element: Element): Loc {
      const aria = h.roleAndName(element)
      if (aria === null) return { kind: "css", value: element.localName }
      return { kind: "role", role: aria.role, ...(h.usable(aria.name) ? { name: aria.name, exact: true } : {}) }
    },
    /** A lasting text right beside the element, or undefined when there is none or it may stand beside a secret. */
    near(element: Element): string | undefined {
      for (let up = h.parent(element), level = 0; up !== null && level < 5 && (up.textContent ?? "").length <= 2_000; up = h.parent(up), level++) {
        const said = m.pieces(up).filter(({ from }) => !element.contains(from) && !h.hidden(from))
        if (said.length === 0) continue
        const row = up.closest("tr,[role=row]")
        if ([...said.map(({ text }) => text), ...(row === null ? [] : m.headers(row).values())].some((text) => SECRET.test(text))) return undefined
        const before = said.filter(({ from }) => (from.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
        const { text, from } = before.at(-1) ?? said[0]!
        if (!h.usable(text) || h.durability(text, "", []) !== "name" || h.pager(up, from)) return undefined
        h.surround(from)
        return text
      }
      return undefined
    },
    /** Where the element is among those its hint finds, for whoever repairs the step. No run uses it. */
    place(element: Element, hint: Loc): Record<string, unknown> | undefined {
      h.deadline = performance.now() + PLACE_BUDGET_MS
      h.around = []
      try {
        h.surround(element)
        const like = hint["kind"] === "role" ? h.byRole(String(hint["role"]), hint["name"] === undefined ? null : String(hint["name"]), element) : h.byCss(String(hint["value"]))
        const all = like.find(document, 201)
        const index = all.indexOf(element) + 1
        if (index === 0 || all.length > 200) return undefined
        const near = h.near(element)
        return { index, count: all.length, ...(near === undefined ? {} : { near }) }
      } catch {
        return undefined
      }
    },
    /** Typing in rich text belongs to the editor, not to the paragraph inside it. */
    host(element: Element): Element {
      let host = element
      if (element instanceof HTMLElement && element.isContentEditable) while (host.parentElement?.isContentEditable === true) host = host.parentElement
      return host
    },
    /** The control a click on `element` is meant for, when a click on that control's middle would reach it too. */
    control(element: Element): Element {
      if (element instanceof HTMLElement && element.isContentEditable) return h.host(element)
      for (let up: Element | null = element; up !== null; up = h.parent(up)) {
        if (up !== element && up.localName === "label" && (up as HTMLLabelElement).control !== null) return up
        if (!up.matches(CONTROL)) continue
        if (up === element || up.querySelector(CONTROL) === null) return up
        const box = up.getBoundingClientRect()
        const hit = (up.getRootNode() as Document | ShadowRoot).elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return hit?.closest(CONTROL) === up ? up : element
      }
      return element
    },
  }

  const last: { element: Element | null; target: Loc | null; field: string; clicked: Element | null; hint: Loc | undefined; place: Record<string, unknown> | undefined; around: string[] } = { hint: undefined, place: undefined, around: [], element: null, target: null, field: "", clicked: null }
  // Each frame has a chooser of its own, so its fields need names no other frame gives.
  const frame = Math.random().toString(36).slice(2)
  let fields = 0
  const recorder = {
    /** The element a recorder action is about: what the event being handled touched, or a toolbar check's own target. */
    element(action: Record<string, unknown>): Element | undefined {
      const name = String(action["name"])
      if (name.startsWith("assert")) {
        const found = h.pw().$$(String(action["selector"]))
        return found.length === 1 ? found[0] : undefined
      }
      const touched = globalThis.event?.composedPath()[0]
      if (!(touched instanceof Element)) return undefined
      // A styled toggle hides its checkbox, which a run cannot click: its label stands for it.
      if ((name === "check" || name === "uncheck") && touched instanceof HTMLInputElement && (h.hidden(touched) || touched.getBoundingClientRect().width < 2 || getComputedStyle(touched).opacity === "0") && touched.labels?.[0] !== undefined) return touched.labels[0]
      return name === "click" ? h.control(touched) : name === "fill" || name === "press" ? h.host(touched) : touched
    },
    /** What is added to the action: the element's locator, or null and what the element is. */
    target(action: Record<string, unknown>): Record<string, unknown> {
      try {
        const element = recorder.element(action)
        if (element === undefined) return { target: null }
        // Typing sends one event per key: the field is identified on the first.
        const typing = action["name"] === "fill"
        const same = typing && last.element === element
        const target = same ? last.target : h.run(element, action["name"] === "assertText")
        if (!same) last.hint = target === null ? h.hint(element) : undefined
        if (!same) last.place = last.hint === undefined ? undefined : h.place(element, last.hint)
        if (!same) last.around = h.around
        // Clicking a checkbox's label also reports the tick, before the browser does anything else: both are one gesture.
        const touched = globalThis.event?.composedPath()[0]
        const completes = /^(?:un)?check$/.test(String(action["name"])) && last.clicked !== null && touched instanceof HTMLInputElement && Array.from(touched.labels ?? []).some((label) => label.contains(last.clicked) && recorder.plain(last.clicked!, label))
        if (!same) last.field = `${frame}-${++fields}`
        last.element = typing ? element : null
        last.target = target
        last.clicked = action["name"] === "click" && touched instanceof Element ? touched : null
        if (last.clicked !== null) setTimeout(() => (last.clicked = null))
        return { target, ...(completes ? { completesClick: true } : {}), ...(target === null ? { hint: last.hint, place: last.place } : {}), around: last.around, ...(typing ? { field: last.field } : {}) }
      } catch {
        return { target: null }
      }
    },
    /** Whether nothing with a click of its own lies between `clicked` and its label. */
    plain(clicked: Element, label: Element): boolean {
      for (let up: Element | null = clicked; up !== null && up !== label; up = h.parent(up)) if (up.matches(CONTROL)) return false
      return true
    },
  }
  const key = Symbol.for(arg.key)
  if (Object.getOwnPropertyDescriptor(globalThis, key) !== undefined) return
  Object.defineProperty(globalThis, key, { value: (element: Element) => ({ target: h.run(element), around: h.around }) })
  // Read by the one wrapper around the recorder's binding (scroll_observer.ts). Like the picker above, the page cannot replace it.
  Object.defineProperty(globalThis, Symbol.for("apiweave.recording.actionTarget"), { value: (action: Record<string, unknown>) => recorder.target(action) })
}

/** The chooser and the record matcher as one script: they share the reading of a record with the run's selector engine. */
export function chooserScript(): string {
  const arg: ChooserArg = { key: CHOOSER_KEY, budgetMs: CHOOSE_BUDGET_MS, roles: BrowserAriaRoleSchema.options, generated: GENERATED_NAME.source }
  return `(${installChooser.toString()})(${JSON.stringify(arg)}, (${recordMatcher.toString()})())`
}

export async function installTargetIdentity(context: BrowserContext, openPage?: Page): Promise<void> {
  await context.addInitScript({ content: chooserScript() })
  if (openPage === undefined) return
  await Promise.all(openPage.frames().map((frame) => within(frame.evaluate(chooserScript()), SEED_BUDGET_MS, undefined)))
}

/** The locator of a picked element, relative to its own frame (null when nothing names it alone), and the text around it for the secret check. */
export async function identifyPicked(picked: Locator): Promise<{ readonly target: BrowserLocator | null; readonly around: readonly string[] }> {
  const none = { target: null, around: [] }
  const handle = await picked.elementHandle({ timeout: 1_000 }).catch(() => null)
  if (handle === null) return none
  try {
    await (await handle.ownerFrame())?.evaluate(chooserScript())
    const answer = await within(
      handle.evaluate((element, key) => (globalThis as unknown as Record<symbol, (element: Element) => unknown>)[Symbol.for(key)]!(element as Element), CHOOSER_KEY),
      1_500,
      null,
    )
    const parsed = z.object({ target: BrowserLocatorSchema, around: z.array(z.string()) }).safeParse(answer)
    return parsed.success ? parsed.data : none
  } catch {
    return none
  } finally {
    await handle.dispose().catch(() => undefined)
  }
}
