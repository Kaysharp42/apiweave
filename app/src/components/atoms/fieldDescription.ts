/**
 * The control's `aria-describedby`: its own message (or hint) id, then the
 * enclosing FormField's. An `error` joins the FormField hint instead of
 * replacing it, so the hint is still announced.
 */
export function fieldDescriptionIds(
  id: string,
  error: string | undefined,
  helperText: string | undefined,
  describedBy: string | undefined,
): string | undefined {
  const own = error ? `${id}-error` : helperText ? `${id}-helper` : null;
  return [own, describedBy ?? null].filter(Boolean).join(" ") || undefined;
}
