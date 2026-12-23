import { Suspense } from "react";
import { FormField } from "../molecules/FormField";
import { registerTemplateCompletion } from "../../utils/monacoTemplateCompletion";
import { MONACO_THEME } from "../../utils/monacoTheme";
import { MonacoEditor } from "./lazyMonaco";

/**
 * The error edge of a well holding Monaco: an outer ring. FIELD_ERROR_CLASS is
 * an inset ring, which Monaco's opaque canvas paints over.
 */
const MONACO_WELL_ERROR_CLASS = "ring-1 ring-status-error";

/** A labelled Monaco editor in an inset well, for a body that is code. */
export function CodeField({
  label,
  hint,
  error,
  language,
  height,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  error?: string | undefined;
  language: "graphql" | "json" | "xml";
  height: number;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <FormField label={label} hint={hint} {...(error ? { error } : {})}>
      <div
        className={[
          "overflow-hidden rounded-(--aw-radius-md) bg-well shadow-inset",
          error ? MONACO_WELL_ERROR_CLASS : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <Suspense
          fallback={
            <div
              style={{ height }}
              className="flex items-center justify-center text-body text-text-secondary"
            >
              Loading editor…
            </div>
          }
        >
          <MonacoEditor
            height={`${height}px`}
            language={language}
            theme={MONACO_THEME}
            value={value}
            onChange={(next) => onChange(next ?? "")}
            beforeMount={registerTemplateCompletion}
            options={{
              minimap: { enabled: false },
              fontFamily: "JetBrains Mono",
              scrollBeyondLastLine: false,
              tabSize: 2,
              quickSuggestions: { other: true, comments: false, strings: true },
              fixedOverflowWidgets: true,
              // See JsonBodyEditor: the EditContext input path drops keystrokes in this Electron build.
              editContext: false,
              ariaLabel: label,
            }}
          />
        </Suspense>
      </div>
    </FormField>
  );
}
