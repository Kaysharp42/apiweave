import { Suspense } from "react";
import type { JsonValue } from "@shared/types/JsonValue";
import { MonacoDiffEditor } from "../node-modal/lazyMonaco";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { MONACO_THEME } from "../../utils/monacoTheme";
import type { MergeCompareProps } from "../../types";
import { useMergeSides } from "../../contexts/MergeSidesContext";

/** What one side's value reads as in the diff: text as itself, everything else as indented JSON. */
function compareText(value: JsonValue | undefined): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** Both copies of one value side by side when the pane is wide enough, else inline, read-only: the way to see what differs in a long body or script before deciding. */
export function MergeCompare({ label, ours, theirs }: MergeCompareProps) {
  const sideBySide = useMediaQuery("(min-width: 1024px)");
  const sides = useMergeSides();
  const text = typeof ours === "string" && typeof theirs === "string";
  return (
    <div
      // The editor ground is the field well over the float it sits on, not the
      // well over the raised panel `utils/monacoTheme.ts` computes: the merge
      // view is a dialog, so anything else would read a shade darker than the
      // fields beside it. Transparent lets the well here show through.
      className={[
        "overflow-hidden rounded-(--aw-radius-md) bg-well shadow-inset",
        "[&_.monaco-editor]:[--vscode-editor-background:transparent]!",
        "[&_.monaco-diff-editor]:[--vscode-editor-background:transparent]!",
        "[&_.monaco-editor]:[--vscode-editorGutter-background:transparent]!",
        "[&_.monaco-diff-editor]:[--vscode-editorGutter-background:transparent]!",
      ].join(" ")}
    >
      <Suspense
        fallback={
          <div className="flex h-48 items-center justify-center text-xs text-text-secondary">
            Loading editor…
          </div>
        }
      >
        <MonacoDiffEditor
          height="220px"
          language={text ? "plaintext" : "json"}
          theme={MONACO_THEME}
          original={compareText(ours)}
          modified={compareText(theirs)}
          options={{
            readOnly: true,
            minimap: { enabled: false },
            renderSideBySide: sideBySide,
            scrollBeyondLastLine: false,
            fontFamily: "JetBrains Mono",
            fixedOverflowWidgets: true,
            editContext: false,
            ariaLabel:
              sides === null
                ? `Compare your copy with the remote copy of ${label}`
                : `Compare the ${sides.ours} copy with the ${sides.theirs} copy of ${label}`,
          }}
        />
      </Suspense>
    </div>
  );
}
