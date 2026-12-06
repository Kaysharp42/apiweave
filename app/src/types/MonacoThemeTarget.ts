import type { editor } from "monaco-editor";

/**
 * The one Monaco surface the theme installer needs. Narrowed so a test can
 * pass a stub — importing the editor itself would load the whole bundle.
 */
export interface MonacoThemeTarget {
  readonly editor: {
    defineTheme(themeName: string, themeData: editor.IStandaloneThemeData): void;
  };
}
