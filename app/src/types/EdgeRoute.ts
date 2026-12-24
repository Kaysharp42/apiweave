/**
 * The way an edge the default curve would draw badly takes through the empty
 * space of the canvas: x, y, x, ..., x. It leaves its source level to the first
 * x, goes to the first y, and so on, and from the last x runs level into its
 * target. The heights of the two ends come from their handles when drawn.
 */
export type EdgeRoute = readonly number[];
