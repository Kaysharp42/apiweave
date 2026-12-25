/** Main's question to an open interface: are its unsaved edits of this workspace saved? */
export interface EditsSettleRequest {
  readonly requestId: number
  readonly workspaceId: string
}
