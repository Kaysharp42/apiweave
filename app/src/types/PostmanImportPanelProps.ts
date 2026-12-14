export interface PostmanImportPanelProps {
  /** The project the import dialog was opened from; pre-selected when importing into an existing one. */
  readonly projectId?: string | undefined;
  readonly onImported: (projectId: string) => void;
}
