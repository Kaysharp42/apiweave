/**
 * Put text on the clipboard. Where the clipboard API refuses, `field` is
 * selected and copied, or a temporary one when there is none holding the text.
 */
export async function copyText(
  text: string,
  field: HTMLTextAreaElement | null,
): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (field) {
      field.select();
      document.execCommand("copy");
      return;
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    document.body.removeChild(textarea);
  }
}
