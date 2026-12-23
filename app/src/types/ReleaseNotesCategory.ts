/** One `###` group of a release, such as Added or Security. */
export interface ReleaseNotesCategory {
  readonly name: string;
  /** Markdown of each top-level bullet, without its marker. */
  readonly items: readonly string[];
}
