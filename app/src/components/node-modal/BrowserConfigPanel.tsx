import { useEffect, useState, type ReactNode } from "react";
import { Crosshair, Globe, Settings } from "lucide-react";
import { Input } from "../atoms/Input";
import { Select } from "../atoms/Select";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { TemplateInput } from "../molecules/TemplateAutocomplete";
import { BrowserLocatorEditor } from "../molecules/BrowserLocatorEditor";
import { SwitchRow } from "../molecules/SwitchRow";
import { MissingSecretNotice } from "../molecules/MissingSecretNotice";
import { BrowserNeedsReviewView } from "./BrowserNeedsReviewView";
import { createCardIcon } from "./createCardIcon";
import { secretNameOf } from "./SecretNameField";
import { describeLocator } from "@shared/browser/describe_locator";
import {
  actionNeedsLocator,
  configFromDraft,
  defaultMatch,
  draftFromConfig,
  extractNeedsLocator,
  SUPPORTED_BROWSER_ACTIONS,
} from "../../utils/browserStep";
import { labelledOptions } from "../../utils/labelledOptions";
import type { BrowserConfigPanelProps, BrowserStepDraft } from "../../types";

const GlobeCardIcon = createCardIcon(Globe);
const CrosshairCardIcon = createCardIcon(Crosshair);
const SettingsCardIcon = createCardIcon(Settings);

const MATCH_OPTIONS = labelledOptions<BrowserStepDraft["match"]>({
  contains: "contains",
  equals: "is exactly",
  matches: "matches the regular expression",
});

const EXTRACT_SOURCES = labelledOptions<BrowserStepDraft["from"]>({
  text: "the element's text",
  value: "a field's value",
  attribute: "an attribute of the element",
  url: "the page address",
  title: "the page title",
});

/** A select over a fixed table of options; `onChange` only ever receives one of their values. */
function OptionSelect<T extends string>({
  options,
  value,
  onChange,
  placeholder,
}: {
  options: readonly { readonly value: T; readonly label: string }[];
  value: T | "";
  onChange: (value: T) => void;
  placeholder?: string;
}) {
  return (
    <Select
      value={value}
      onChange={(event) => {
        const next = options.find(
          (option) => option.value === event.target.value,
        );
        if (next) onChange(next.value);
      }}
    >
      {placeholder !== undefined ? (
        <option value="">{placeholder}</option>
      ) : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  );
}

/** An expect step's two fields: how to compare, then the expected text. */
function ExpectFields({
  subject,
  expectedLabel,
  hint,
  draft,
  update,
  children,
}: {
  subject: string;
  expectedLabel: string;
  hint?: string | undefined;
  draft: BrowserStepDraft;
  update: (patch: Partial<BrowserStepDraft>) => void;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,14rem)_1fr]">
      <FormField label={subject}>
        <OptionSelect
          options={MATCH_OPTIONS}
          value={draft.match}
          onChange={(match) => update({ match })}
        />
      </FormField>
      <FormField
        label={expectedLabel}
        {...(hint !== undefined ? { hint } : {})}
      >
        {children}
      </FormField>
    </div>
  );
}

function DialogSelect({
  value,
  onChange,
}: {
  value: BrowserStepDraft["dialog"];
  onChange: (dialog: BrowserStepDraft["dialog"]) => void;
}) {
  return (
    <FormField
      label="If the page asks for confirmation"
      hint="A JavaScript alert, confirm() or prompt() this step opens. Left alone, it is cancelled."
    >
      <Select
        value={value}
        onChange={(event) => {
          const dialog = event.target.value;
          onChange(dialog === "accept" || dialog === "dismiss" ? dialog : "");
        }}
      >
        <option value="">Cancel it (default)</option>
        <option value="accept">Click OK</option>
        <option value="dismiss">Click Cancel</option>
      </Select>
    </FormField>
  );
}

/** The action's own fields, other than the element it acts on. */
// fallow-ignore-next-line complexity -- one branch per browser action: the panel is the action table
function ActionFields({
  draft,
  update,
}: {
  draft: BrowserStepDraft;
  update: (patch: Partial<BrowserStepDraft>) => void;
}) {
  switch (draft.action) {
    case "navigate":
      return (
        <FormField
          label="Page address"
          hint="Usually starts with an environment variable, such as {{env.BASE_URL}}/login."
        >
          <TemplateInput
            value={draft.url}
            onValueChange={(url) => update({ url })}
            placeholder="{{env.BASE_URL}}/login"
            className="font-mono"
          />
        </FormField>
      );
    case "fill":
      return (
        <FormField
          label="Text to type"
          hint="Replaces what the field holds. For a password, use a secret: {{secrets.NAME}}. Never type it here."
        >
          <TemplateInput
            value={draft.value}
            onValueChange={(value) => update({ value })}
            placeholder="{{env.TEST_EMAIL}}"
          />
          {secretNameOf(draft.value) !== "" && (
            <MissingSecretNotice name={secretNameOf(draft.value)} />
          )}
        </FormField>
      );
    case "click":
      return (
        <div className="space-y-3">
          <div className="-mx-4 divide-y divide-border">
            <SwitchRow
              title="Double-click"
              checked={draft.clickCount === 2}
              onChange={(next) => update({ clickCount: next ? 2 : 1 })}
            />
            <SwitchRow
              title="Right-click"
              checked={draft.button === "right"}
              onChange={(next) => update({ button: next ? "right" : "left" })}
            />
          </div>
          <DialogSelect
            value={draft.dialog}
            onChange={(dialog) => update({ dialog })}
          />
        </div>
      );
    case "press":
      return (
        <div className="space-y-4">
          <FormField
            label="Key"
            hint="A key name such as Enter, Tab, Escape or ArrowDown, or a combination such as Control+A."
          >
            <Input
              value={draft.key}
              onChange={(event) => update({ key: event.target.value })}
              className="max-w-60 font-mono"
            />
          </FormField>
          <div className="-mx-4">
            <SwitchRow
              title="Press it on a specific element"
              description="Otherwise the key goes to whatever has focus."
              checked={draft.pressOnElement}
              onChange={(next) => update({ pressOnElement: next })}
            />
          </div>
          <DialogSelect
            value={draft.dialog}
            onChange={(dialog) => update({ dialog })}
          />
        </div>
      );
    case "select":
      return (
        <FormField
          label="Option to choose"
          hint="The option's visible text or its value. Separate several with commas for a multi-select."
        >
          <TemplateInput
            value={draft.values.join(", ")}
            onValueChange={(value) =>
              update({ values: value.split(",").map((part) => part.trim()) })
            }
            placeholder="Pro"
          />
        </FormField>
      );
    case "expect-visible":
      return (
        <div className="-mx-4">
          <SwitchRow
            title="Expect it to be hidden instead"
            checked={!draft.visible}
            onChange={(next) => update({ visible: !next })}
          />
        </div>
      );
    case "expect-text":
      return (
        <ExpectFields
          subject="The text"
          expectedLabel="Expected text"
          hint="Spaces and line breaks are compared loosely."
          draft={draft}
          update={update}
        >
          <TemplateInput
            value={draft.text}
            onValueChange={(text) => update({ text })}
            placeholder="Welcome"
          />
        </ExpectFields>
      );
    case "expect-value":
      return (
        <ExpectFields
          subject="The value"
          expectedLabel="Expected value"
          hint="What the field holds."
          draft={draft}
          update={update}
        >
          <TemplateInput
            value={draft.value}
            onValueChange={(value) => update({ value })}
          />
        </ExpectFields>
      );
    case "expect-url":
      return (
        <ExpectFields
          subject="The address"
          expectedLabel="Expected address"
          draft={draft}
          update={update}
        >
          <TemplateInput
            value={draft.url}
            onValueChange={(url) => update({ url })}
            placeholder="/dashboard"
            className="font-mono"
          />
        </ExpectFields>
      );
    case "extract":
      return (
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="Read">
            <OptionSelect
              options={EXTRACT_SOURCES}
              value={draft.from}
              onChange={(from) => update({ from })}
            />
          </FormField>
          <FormField
            label="Into the variable"
            hint="Later steps read it as {{variables.NAME}}."
          >
            <Input
              value={draft.variable}
              onChange={(event) => update({ variable: event.target.value })}
              placeholder="orderId"
              className="font-mono"
            />
          </FormField>
          {draft.from === "attribute" ? (
            <FormField label="Attribute" className="md:col-span-2">
              <Input
                value={draft.attribute}
                onChange={(event) => update({ attribute: event.target.value })}
                placeholder="href"
                className="max-w-60 font-mono"
              />
            </FormField>
          ) : null}
        </div>
      );
    case "check":
    case "uncheck":
    case "hover":
    case "needs-review":
      return null;
  }
}

const SCROLL_TO_ACTIONS: ReadonlySet<BrowserStepDraft["action"]> = new Set([
  "click",
  "fill",
  "press",
  "check",
  "uncheck",
  "hover",
  "select",
]);

function needsLocator(draft: BrowserStepDraft): boolean {
  if (draft.action === "press") return draft.pressOnElement;
  if (draft.action === "extract") return extractNeedsLocator(draft.from);
  return actionNeedsLocator(draft.action);
}

/** A click with a stored position is pinned to that point, so its target is not editable here. */
function isPositionedClick(draft: BrowserStepDraft): boolean {
  return (
    draft.action === "click" &&
    (draft.position !== undefined || draft.positionInvalid !== undefined)
  );
}

function positionGuidance(draft: BrowserStepDraft): string {
  if (draft.position === undefined) {
    return "This click has an invalid position, so it is blocked. Re-record from here to record the click again.";
  }
  const { x, y, width, height } = draft.position;
  return `This click is measured at offset ${x}, ${y} in a ${width} × ${height} px padding box. Its target is read-only; use Re-record from here to change it.`;
}

/** One browser step: what it does, the element it acts on, and how long it may wait. */
export function BrowserConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab,
}: BrowserConfigPanelProps) {
  const [draft, setDraft] = useState<BrowserStepDraft>(() =>
    draftFromConfig(initialConfig),
  );

  useEffect(() => {
    setDraft(draftFromConfig(initialConfig));
  }, [initialConfig]);

  const update = (patch: Partial<BrowserStepDraft>): void => {
    const next = { ...draft, ...patch };
    setDraft(next);
    workingDataRef.current = {
      ...workingDataRef.current,
      config: configFromDraft(next),
    };
  };

  if (activeTab === "settings") {
    return (
      <Card
        title="Step settings"
        icon={SettingsCardIcon}
        flush
        headingLevel={3}
      >
        <div className="space-y-4 px-4 pt-2 pb-4">
          <FormField
            label="Wait up to (milliseconds)"
            hint="How long the step waits for the element or the check before failing. Empty: 10000, or 30000 to open a page."
          >
            <Input
              type="number"
              min={100}
              max={300000}
              value={draft.timeoutMs ?? ""}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10);
                update({
                  timeoutMs:
                    Number.isInteger(parsed) && parsed >= 100
                      ? Math.min(parsed, 300_000)
                      : null,
                });
              }}
              placeholder={draft.action === "navigate" ? "30000" : "10000"}
              className="max-w-40 font-mono"
            />
          </FormField>
          <FormField
            label="Description"
            hint="A note for whoever reads the workflow."
          >
            <Input
              value={draft.description}
              onChange={(event) => update({ description: event.target.value })}
              maxLength={500}
            />
          </FormField>
        </div>
        <SwitchRow
          title="Continue the run if this step fails"
          checked={draft.continueOnFail}
          onChange={(next) => update({ continueOnFail: next })}
        />
      </Card>
    );
  }

  if (draft.action === "needs-review") {
    return <BrowserNeedsReviewView draft={draft} update={update} />;
  }

  const positioned = isPositionedClick(draft);

  return (
    <div className="space-y-4">
      <Card title="Step" icon={GlobeCardIcon} headingLevel={3}>
        <div className="space-y-4">
          <FormField label="What this step does">
            <OptionSelect
              options={SUPPORTED_BROWSER_ACTIONS}
              value={draft.action}
              onChange={(action) => {
                const returningToPositionedClick =
                  action === "click" &&
                  draft.action !== "click" &&
                  (draft.position !== undefined ||
                    draft.positionInvalid !== undefined);
                update({
                  action,
                  match: defaultMatch(action),
                  needsReviewReason: null,
                  needsReviewHasLocator: false,
                  ...(returningToPositionedClick
                    ? { locator: draftFromConfig(initialConfig).locator }
                    : {}),
                });
              }}
            />
          </FormField>
          <ActionFields draft={draft} update={update} />
        </div>
      </Card>
      {needsLocator(draft) ? (
        <Card title="Element" icon={CrosshairCardIcon} headingLevel={3}>
          {positioned ? (
            <div className="space-y-3">
              <p
                role="note"
                className="rounded-(--aw-radius-md) bg-well p-3 text-xs text-text-secondary shadow-inset"
              >
                {positionGuidance(draft)}
              </p>
              <p className="break-all font-mono text-xs text-text-secondary">
                {`page.${describeLocator(draft.locator)}`}
              </p>
            </div>
          ) : (
            <BrowserLocatorEditor
              locator={draft.locator}
              onChange={(locator) => update({ locator })}
            />
          )}
          {SCROLL_TO_ACTIONS.has(draft.action) ? (
            <div className="-mx-4 -mb-4 mt-4 border-t border-border">
              <SwitchRow
                title="Scroll to it first"
                description="Scrolls to it and lets the page react before the step acts. If a list closes when the page scrolls, turn this on for the step that opens the list, not for the option."
                checked={draft.scrollTo !== null}
                onChange={(next) => update({ scrollTo: next ? 0.5 : null })}
              />
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
