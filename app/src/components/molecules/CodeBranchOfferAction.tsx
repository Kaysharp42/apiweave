import { useState } from "react";
import { Button } from "../atoms/Button";

/** The offer's button, busy while it reads what it is about to act on. */
export function CodeBranchOfferAction({
  label,
  onAct,
}: {
  readonly label: string;
  readonly onAct: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      size="xs"
      className="mt-2 h-auto! min-h-6 py-0.5 text-left break-all"
      loading={busy}
      onClick={() => {
        setBusy(true);
        void onAct().finally(() => setBusy(false));
      }}
    >
      {label}
    </Button>
  );
}
