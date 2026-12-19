export interface BackgroundRefreshInput {
  /** Hydration version captured before the fetch was issued. */
  readonly hydrationVersionAtRequest: number;
  /** Hydration version now the fetch has resolved. */
  readonly hydrationVersionNow: number;
  /** The tab has unsaved changes. */
  readonly tabIsDirty: boolean;
  /** Revision of the workflow the tab holds now; undefined when it holds none (then the read is applied). */
  readonly tabRevision: number | undefined;
  /** Revision of the workflow the fetch returned. */
  readonly fetchedRevision: number;
}
