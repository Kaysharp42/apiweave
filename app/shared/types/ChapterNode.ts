/** What finding chapters reads of a stored node; a canvas node maps onto it. */
export interface ChapterNode {
  readonly nodeId: string
  readonly type: string
  /** When set, `position` is relative to that frame. */
  readonly parentId?: string | undefined
  readonly position: { readonly x: number; readonly y: number }
  readonly label?: string | null | undefined
  readonly config?: object | undefined
}
