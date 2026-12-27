import { FormData } from "undici"
import type { SentFormField } from "@shared/types/SentFormField"
import type { SentRequest } from "@shared/types/SentRequest"
import { MAX_RESPONSE_BODY_BYTES } from "../db/constants"
import { ADDRESS_ONLY_NAME, isSentSensitiveName, isTokenCount } from "@shared/credentials/credentials"
import { hideNamedValues, isHarmlessValue } from "@shared/credentials/hide_named_values"
import { SECRET_PLACEHOLDER, redactUrlForRunHistory } from "../services/secret_utils"
import type { OutgoingRequest } from "./safe_http"
import { withoutCutSecret } from "./secret_masker"

/*
 * What run history keeps of an HTTP request. A credential is hidden here by
 * where it is and by its name, whatever its value; the run's masker then hides
 * every secret value wherever else it appears.
 */

const HIDING = { mark: SECRET_PLACEHOLDER }

interface SentRequestContext {
  /** The address the step asked for: a request that went elsewhere was redirected. */
  readonly url: string
  readonly method: string
  /** The headers and query parameters authentication added. */
  readonly authHeaders: Readonly<Record<string, string>>
  readonly authQuery: Readonly<Record<string, string>>
  /** The body as fields, when it was built as a form; a signed request sends it as bytes. */
  readonly form: FormData | undefined
  /** The run's secret values, so that a cut body does not end in part of one. */
  readonly secrets: readonly string[]
}

export function sentRequest(sent: OutgoingRequest, context: SentRequestContext): SentRequest {
  const authHeaders = new Set(Object.keys(context.authHeaders).map((name) => name.toLowerCase()))
  const headers = Object.fromEntries(
    Object.entries(sent.headers).map(([name, value]) => [
      name,
      hiddenByName(name, value) || authHeaders.has(name.toLowerCase()) ? SECRET_PLACEHOLDER : value,
    ]),
  )
  const redirected = sent.url !== context.url || sent.method !== context.method.toUpperCase()
  return {
    headers,
    ...sentBody(sent, context),
    // A redirect's fragment is never sent.
    ...(redirected ? { redirectedTo: { method: sent.method, url: storedAddress(sent.url.split("#")[0]!, Object.keys(context.authQuery)) } } : {}),
    ...(sent.started ? {} : { notSent: true }),
  }
}

/**
 * An address as run history keeps it: no userinfo, and `<SECRET>` for the value
 * of every parameter authentication added or whose name says it is a
 * credential. Nothing else is rewritten.
 */
export function storedAddress(url: string, authQuery: readonly string[]): string {
  return maskQuery(redactUrlForRunHistory(url), (name, value) => authQuery.includes(name) || ADDRESS_ONLY_NAME.test(name) || hiddenByName(name, value))
}

/** A header or parameter whose name says it holds a credential, and not a count of tokens. */
function hiddenByName(name: string, value: string): boolean {
  return isSentSensitiveName(name) && !isTokenCount(name, value)
}

type SentBody = Pick<SentRequest, "body" | "binary" | "bodySizeBytes" | "truncated">

/** A redirect may have dropped the body, so what was built is read only when bytes or a form went out. */
function sentBody({ body, headers }: OutgoingRequest, { form, secrets }: SentRequestContext): SentBody {
  if (body === undefined || body === null) return {}
  if (typeof body === "string") {
    const kept = cutText(body, MAX_RESPONSE_BODY_BYTES, secrets)
    return { body: hideNamedValues(kept, HIDING), bodySizeBytes: Buffer.byteLength(body), ...(kept === body ? {} : { truncated: true }) }
  }
  const bodySizeBytes = wireSize(body, headers)
  const fields = body instanceof FormData ? body : form
  return fields === undefined ? { binary: true, ...bodySizeBytes } : { ...formFields(fields, secrets), ...bodySizeBytes }
}

/** The size of a body that is not text: what the request declared, else the length of its bytes. */
function wireSize(body: unknown, headers: OutgoingRequest["headers"]): Pick<SentRequest, "bodySizeBytes"> {
  const length = Object.entries(headers).find(([name]) => name.toLowerCase() === "content-length")?.[1]
  const size = length === undefined ? (body as Partial<Buffer>).byteLength : Number(length)
  return size === undefined ? {} : { bodySizeBytes: size }
}

/** The value of one form field: hidden whole under a credential's name, else read as a text of its own. */
function hideFieldValue(name: string, value: string): string {
  if (!isSentSensitiveName(name) || isTokenCount(name, value)) return hideNamedValues(value, HIDING)
  return isHarmlessValue(value, HIDING) ? value : SECRET_PLACEHOLDER
}

/** Every field, in order. Together, names and values take no more than a response body may. */
function formFields(form: FormData, secrets: readonly string[]): SentBody {
  const fields: SentFormField[] = []
  let room = MAX_RESPONSE_BODY_BYTES
  for (const [name, value] of form) {
    if (room <= 0) return { body: fields, truncated: true }
    room -= Buffer.byteLength(name)
    if (typeof value !== "string") {
      fields.push({ name, fileName: value.name, ...(value.type ? { type: value.type } : {}), sizeBytes: value.size })
      continue
    }
    const kept = cutText(value, Math.max(0, room), secrets)
    fields.push({ name, value: hideFieldValue(name, kept) })
    if (kept !== value) return { body: fields, truncated: true }
    room -= Buffer.byteLength(value)
  }
  return { body: fields }
}

/** `text` cut to `maxBytes`, as a response body is: whole characters, and no part of a secret at the end. */
function cutText(text: string, maxBytes: number, secrets: readonly string[]): string {
  if (Buffer.byteLength(text) <= maxBytes) return text
  const head = new TextDecoder().decode(Buffer.from(text).subarray(0, maxBytes), { stream: true })
  return withoutCutSecret(head, secrets)
}

/** `url` with the value of every query parameter `hidden` names replaced, and nothing else rewritten. */
function maskQuery(url: string, hidden: (name: string, value: string) => boolean): string {
  return url.replace(/([?&])([^=&#]+)=([^&#]+)/g, (all, separator: string, raw: string, value: string) => {
    // A placeholder nothing filled is no credential, and says what the step lacks.
    if (/^(?:\{\{|%7B%7B).*(?:\}\}|%7D%7D)$/i.test(value)) return all
    let name = raw
    try {
      name = decodeURIComponent(raw.replace(/\+/g, " "))
    } catch {
      // Not percent-encoded text: compare it as written.
    }
    return hidden(name, value) ? `${separator}${raw}=${SECRET_PLACEHOLDER}` : all
  })
}
