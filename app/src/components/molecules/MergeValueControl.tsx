import { Suspense } from "react";
import { Input } from "../atoms/Input";
import { FIELD_ERROR_CLASS } from "../atoms/fieldClasses";
import { MonacoEditor } from "../node-modal/lazyMonaco";
import { MONACO_THEME } from "../../utils/monacoTheme";
import type { MergeValueControlProps } from "../../types";

/** The long value in Monaco: as its own text when it is text, as JSON otherwise. */
function MonacoValue({
  label,
  text,
  textValue,
  onChange,
}: {
  readonly label: string;
  readonly text: string;
  readonly textValue: boolean;
  readonly onChange: (text: string) => void;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex h-40 items-center justify-center text-xs text-text-secondary">
          Loading editor…
        </div>
      }
    >
      <MonacoEditor
        height="160px"
        language={textValue ? "plaintext" : "json"}
        theme={MONACO_THEME}
        value={text}
        onChange={(next) => onChange(next ?? "")}
        options={{
          minimap: { enabled: false },
          fontFamily: "JetBrains Mono",
          scrollBeyondLastLine: false,
          tabSize: 2,
          fixedOverflowWidgets: true,
          // See JsonBodyEditor: the EditContext input path drops keystrokes in this Electron build.
          editContext: false,
          ariaLabel: `Result for ${label}`,
        }}
      />
    </Suspense>
  );
}

/**
 * A value being written: an inline input for a short value, Monaco for a long
 * one. A text value is edited as itself and stays text; anything else is
 * edited as JSON, so its type is explicit. Whatever does not parse is said
 * below the control, and the caller decides nothing on it.
 */
export function MergeValueControl({
  label,
  value,
  text,
  long,
  textValue,
  disabled,
  error,
  onChange,
}: MergeValueControlProps) {
  const invalid = error !== null;
  const errorId = `${label.replace(/\s+/g, "-")}-error`;
  const described = invalid ? { "aria-describedby": errorId } : {};
  return (
    <div className="space-y-1">
      {long ? (
        <div
          // Same ground as the merge view's fields: the well over the dialog's
          // float, not over the raised panel (see MergeCompare).
          className={[
            "overflow-hidden rounded-(--aw-radius-md) bg-well shadow-inset",
            "[&_.monaco-editor]:[--vscode-editor-background:transparent]!",
            "[&_.monaco-editor]:[--vscode-editorGutter-background:transparent]!",
            // The well lost its border, so an invalid value needs the field's error edge.
            invalid ? FIELD_ERROR_CLASS : "",
          ].join(" ")}
          aria-invalid={invalid}
          {...described}
        >
          <MonacoValue
            label={label}
            text={text}
            textValue={textValue}
            onChange={onChange}
          />
        </div>
      ) : (
        <Input
          size="sm"
          className="font-mono text-xs"
          value={text}
          disabled={disabled}
          placeholder={
            value === undefined ? "No value yet — type a value to keep one" : undefined
          }
          aria-label={`Result for ${label}`}
          aria-invalid={invalid}
          {...described}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {invalid && (
        <p
          id={errorId}
          role="alert"
          className="text-2xs text-status-error"
        >
          {error}
        </p>
      )}
      {!long && !textValue && (
        <p className="text-2xs text-text-secondary">
          JSON: text in quotes; numbers, true, false and null as they are.
        </p>
      )}
    </div>
  );
}
