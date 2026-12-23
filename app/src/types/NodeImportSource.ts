/** One tab of the "Import to add nodes" dialog: its copy and its fields. */
export interface NodeImportSource {
  /** The Add nodes group the imported requests land in. */
  readonly groupTitle: string;
  readonly intro: string;
  /** Present when the tab takes a file as well as pasted text. */
  readonly upload?: { readonly accept: string; readonly description: string };
  readonly pasteLabel: string;
  readonly pastePlaceholder: string;
  /** Present when the tab has a sanitize checkbox; the class is its wrapper's. */
  readonly sanitizeClassName?: string;
  /** Whether whitespace alone counts as no input. */
  readonly trimInput: boolean;
  readonly missingInput: string;
  readonly noResultsTitle: string;
  readonly noResultsText: string;
  /** What the saved count counts, in the success message. */
  readonly noun: string;
}
