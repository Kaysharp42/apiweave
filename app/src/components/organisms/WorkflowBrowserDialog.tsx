import { useEffect, useId, useState } from "react";
import { browserLocale, browserTimeZone } from "@shared/browser/browser_locale";
import { Input } from "../atoms/Input";
import { FormField } from "../molecules/FormField";
import { Modal } from "../molecules/Modal";
import { ModalFormFooter } from "../molecules/ModalFormFooter";
import type { BrowserInputResult, CanonicalField, WorkflowBrowserDialogProps } from "../../types";

const LANGUAGE_ERROR = "Not a language this app knows. Use a tag such as fr-FR.";
const TIME_ZONE_ERROR = "Not a time zone this app knows. Use a name such as Europe/Paris.";

function canonicalField(
  input: string,
  canonical: (value: string) => string | undefined,
  error: string,
): CanonicalField {
  const trimmed = input.trim();
  if (trimmed === "") return {};
  const value = canonical(trimmed);
  return value === undefined ? { error } : { value };
}

function canonicalBrowserInput(language: string, timeZone: string): BrowserInputResult {
  const locale = canonicalField(language, browserLocale, LANGUAGE_ERROR);
  const zone = canonicalField(timeZone, browserTimeZone, TIME_ZONE_ERROR);
  if (locale.error !== undefined || zone.error !== undefined) {
    return {
      ...(locale.error !== undefined ? { languageError: locale.error } : {}),
      ...(zone.error !== undefined ? { timeZoneError: zone.error } : {}),
    };
  }
  return {
    settings: {
      ...(locale.value !== undefined ? { locale: locale.value } : {}),
      ...(zone.value !== undefined ? { timezoneId: zone.value } : {}),
    },
  };
}

function BrowserSettingField({
  label,
  hint,
  value,
  error,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}) {
  return (
    <FormField
      label={label}
      hint={hint}
      {...(error !== undefined ? { error } : {})}
    >
      <Input
        aria-label={label}
        placeholder="Browser default"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}

/** Edit the language and time zone pages see in every run of this workflow. */
export function WorkflowBrowserDialog({
  open,
  settings,
  onClose,
  onApply,
}: WorkflowBrowserDialogProps) {
  const formId = useId();
  const [language, setLanguage] = useState(settings.locale ?? "");
  const [timeZone, setTimeZone] = useState(settings.timezoneId ?? "");
  const [languageError, setLanguageError] = useState<string | undefined>(undefined);
  const [timeZoneError, setTimeZoneError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    setLanguage(settings.locale ?? "");
    setTimeZone(settings.timezoneId ?? "");
    setLanguageError(undefined);
    setTimeZoneError(undefined);
  }, [open, settings]);

  const submit = (event: React.FormEvent): void => {
    event.preventDefault();
    const result = canonicalBrowserInput(language, timeZone);
    setLanguageError(result.languageError);
    setTimeZoneError(result.timeZoneError);
    if (result.settings === undefined) return;
    onApply(result.settings);
    onClose();
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title="Browser for this workflow"
      size="sm"
      footer={
        <ModalFormFooter
          formId={formId}
          submitLabel="Apply"
          onCancel={onClose}
          busy={false}
          canSubmit
        />
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4 p-5">
        <p className="text-body text-text-secondary">
          Pages see this language and time zone in every run, on any machine. A recording fills them in.
        </p>
        <BrowserSettingField
          label="Language"
          hint="For example fr-FR. Changes how pages write dates and amounts."
          value={language}
          error={languageError}
          onChange={(value) => {
            setLanguage(value);
            setLanguageError(undefined);
          }}
        />
        <BrowserSettingField
          label="Time zone"
          hint="For example Europe/Paris."
          value={timeZone}
          error={timeZoneError}
          onChange={(value) => {
            setTimeZone(value);
            setTimeZoneError(undefined);
          }}
        />
      </form>
    </Modal>
  );
}
