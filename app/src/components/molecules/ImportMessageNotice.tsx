import { Notice } from "./Notice";
import type { ImportMessage } from "../../types";

/** An import dialog's outcome message, spaced above the tab body. */
export function ImportMessageNotice({
  message,
}: {
  message: ImportMessage | null;
}) {
  if (!message) return null;
  return (
    <div className="mb-4">
      <Notice tone={message.type} title={message.title} live>
        {message.text}
      </Notice>
    </div>
  );
}
