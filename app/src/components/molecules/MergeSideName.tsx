import { TruncatedText } from "../atoms/TruncatedText";

/** A branch name inside the merge view's sentences and buttons: cut short, whole in a tooltip. */
export function MergeSideName({ children }: { readonly children: string }) {
  return (
    <TruncatedText className="inline-block max-w-40 align-bottom">
      {children}
    </TruncatedText>
  );
}
