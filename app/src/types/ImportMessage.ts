/** The outcome line an import dialog shows above its tab body. */
export interface ImportMessage {
  readonly type: "success" | "warning" | "error";
  readonly title: string;
  readonly text: string;
}
