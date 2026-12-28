import { useState } from "react";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { Notice } from "../molecules/Notice";
import { useAppInfo } from "../../hooks/useAppInfo";
import { diagnosticsText } from "../../utils/aboutInfo";
import { AboutContent } from "./AboutContent";
import { appName } from "@shared/utils/appName";

/**
 * Settings › About: the same self-description the About dialog shows, on a
 * page. Copy diagnostics is secondary here because a settings page has no
 * primary action of its own.
 */
export function AboutSettingsPanel() {
  const { info, loadError } = useAppInfo(true);
  const [copied, setCopied] = useState<"diagnostics" | "path" | null>(null);

  const copy = (text: string, kind: "diagnostics" | "path") => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setCopied(kind))
      .catch(() => undefined);
  };

  return (
    <Card
      title={appName()}
      footer={
        <Button
          variant="secondary"
          size="sm"
          disabled={info === null}
          onClick={() => {
            if (info !== null) copy(diagnosticsText(info), "diagnostics");
          }}
        >
          {copied === "diagnostics" ? "Copied" : "Copy diagnostics"}
        </Button>
      }
    >
      {loadError !== null ? (
        <Notice tone="error">{loadError}</Notice>
      ) : info === null ? (
        <div
          aria-busy="true"
          className="flex items-center gap-2 text-text-secondary"
        >
          <Spinner size="sm" />
          <span>Reading version details…</span>
        </div>
      ) : (
        <AboutContent
          info={info}
          loadError={null}
          copied={copied}
          onCopy={copy}
          showHeader={false}
        />
      )}
    </Card>
  );
}
