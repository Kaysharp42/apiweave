import { Notice } from "../molecules/Notice";

/** What a redirect to another origin did not take along: most often why the second server refused the step. */
export function RedirectWarningNotice({ output }: { output: Record<string, unknown> | null }) {
  const warning = output?.redirectWarning;
  if (typeof warning !== "string") return null;
  return (
    <div className="mb-3">
      <Notice tone="warning" title="Redirect">
        {warning}
      </Notice>
    </div>
  );
}
