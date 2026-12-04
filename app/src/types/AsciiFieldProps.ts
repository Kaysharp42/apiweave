/** Props for the decorative ASCII glow field behind page routes. */
export interface AsciiFieldProps {
  /** Extra classes on the layer, e.g. a z-index. It already fills its
   * positioned parent. */
  className?: string;
  /** Picks the field's texture. Defaults to one seed per page session, so
   * every page shows the same field. */
  seed?: number;
}
