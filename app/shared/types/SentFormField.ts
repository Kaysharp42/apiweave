/** One field of a multipart body as sent. A file field has its name and size, never its contents. */
export type SentFormField = {
  readonly name: string
  readonly value?: string
  readonly fileName?: string
  /** The file's media type, when it has one. */
  readonly type?: string
  readonly sizeBytes?: number
}
