/** What to watch: one finished run, or a whole finished project run. */
export interface FilmSource {
  readonly kind: "run" | "project";
  readonly id: string;
}
