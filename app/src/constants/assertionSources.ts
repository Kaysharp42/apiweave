import type { AssertionSource } from "@shared/types/AssertionSource";

/**
 * The assertion sources, in one place.
 *
 * The add form and the in-place editor both list these; they used to keep their
 * own copies and drift apart (the editor lost the `(prev.*)` suffix). The label
 * names the template the source reads, so the two lists cannot disagree.
 */
export const ASSERTION_SOURCES: ReadonlyArray<{
  value: AssertionSource;
  label: string;
}> = [
  { value: "prev", label: "Previous node result (prev.*)" },
  { value: "variables", label: "Workflow variables (variables.*)" },
  { value: "status", label: "HTTP status code" },
  { value: "cookies", label: "Cookies" },
  { value: "headers", label: "Response headers" },
];
