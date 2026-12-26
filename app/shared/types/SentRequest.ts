import type { SentFormField } from "./SentFormField"

/**
 * What an HTTP request really carried, kept in `RunResult.request` beside its
 * `method` and `url`. Credentials are `<SECRET>`. Absent on runs recorded
 * before it was kept.
 */
export type SentRequest = {
  readonly headers: Readonly<Record<string, string>>
  /** A text body as it was sent, or the fields of a multipart one. */
  readonly body?: string | readonly SentFormField[]
  /** The body is bytes, such as an uploaded file: only its size is kept, and its type in `headers`. */
  readonly binary?: true
  /** Size of the whole body in bytes, when there was one and it is known. */
  readonly bodySizeBytes?: number
  /** `body` is cut at the size a response body is cut at. */
  readonly truncated?: true
  /** Where the last redirect led. `headers` and the body are those of that request. */
  readonly redirectedTo?: { readonly method: string; readonly url: string }
}
