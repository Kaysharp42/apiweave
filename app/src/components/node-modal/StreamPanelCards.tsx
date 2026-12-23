import type { ReactNode } from "react";
import { Cable, Settings, SlidersHorizontal } from "lucide-react";
import type { KeyValuePair } from "@shared/types/KeyValuePair";
import type { StreamFinishCondition } from "@shared/types/StreamFinishCondition";
import { Input } from "../atoms/Input";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { KeyValueEditor } from "../molecules/KeyValueEditor";
import { StreamFinishConditionsEditor } from "../molecules/StreamFinishConditionsEditor";
import { SwitchRow } from "../molecules/SwitchRow";
import { TemplateInput } from "../molecules/TemplateAutocomplete";
import { createCardIcon } from "./createCardIcon";
import { KeyValueCard } from "./KeyValueCard";

const CableCardIcon = createCardIcon(Cable);
export const SettingsCardIcon = createCardIcon(Settings);
export const SlidersCardIcon = createCardIcon(SlidersHorizontal);

/** A card whose body is a vertical stack of fields. */
export function FieldStackCard({
  title,
  icon,
  children,
}: {
  title: string;
  icon: typeof SettingsCardIcon;
  children: ReactNode;
}) {
  return (
    <Card title={title} icon={icon} headingLevel={3}>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}

/** The endpoint address field of a stream panel: a template input that may hold variables and secrets. */
function EndpointUrlField({
  label,
  hint,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  placeholder: string;
  value: string;
  onChange: (url: string) => void;
}) {
  return (
    <FormField label={label} hint={hint}>
      <TemplateInput
        value={value}
        onValueChange={onChange}
        placeholder={placeholder}
        className="font-mono"
      />
    </FormField>
  );
}

/** A whole-number field: a value that does not parse, or is below `min`, leaves the current one. */
export function IntegerField({
  label,
  hint,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  hint?: string | undefined;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <FormField label={label} {...(hint === undefined ? {} : { hint })}>
      <Input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(event) => {
          const parsed = Number.parseInt(event.target.value, 10);
          onChange(Number.isInteger(parsed) && parsed >= min ? parsed : value);
        }}
        className="max-w-40 font-mono"
      />
    </FormField>
  );
}

export function ExtractVariablesField({
  hint,
  rows,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
}: {
  hint: string;
  rows: KeyValuePair[];
  onChange: (rows: KeyValuePair[]) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
}) {
  return (
    <FormField label="Extract variables" hint={hint}>
      <KeyValueEditor
        pairs={rows}
        onChange={onChange}
        keyPlaceholder={keyPlaceholder}
        valuePlaceholder={valuePlaceholder}
      />
    </FormField>
  );
}

/** The on/off settings a stream or call panel offers; each is a boolean on its config. */
interface SwitchConfig {
  sslVerify: boolean;
  continueOnFail: boolean;
  followRedirects?: boolean;
}

/** A flush card of switch rows, each a `[setting, title]` pair. */
export function ConfigSwitchCard({
  title,
  config,
  updateConfig,
  switches,
}: {
  title: string;
  config: SwitchConfig;
  updateConfig: (patch: Partial<SwitchConfig>) => void;
  switches: readonly (readonly [keyof SwitchConfig, string])[];
}) {
  return (
    <Card title={title} icon={SettingsCardIcon} flush headingLevel={3}>
      <div className="divide-y divide-border">
        {switches.map(([setting, label]) => (
          <SwitchRow
            key={setting}
            title={label}
            checked={config[setting] ?? false}
            onChange={(next) => updateConfig({ [setting]: next })}
          />
        ))}
      </div>
    </Card>
  );
}

/** The config fields every stream panel's shared tabs read and write. */
interface StreamTabsConfig extends SwitchConfig {
  url: string;
  queryParams: KeyValuePair[];
  headers: KeyValuePair[];
  finishConditions: StreamFinishCondition[];
  timeout: number;
}

/**
 * The tabs a connection-based stream panel (SSE, WebSocket) shares: the query
 * parameters under its own endpoint fields, request headers, finish rules, and
 * the limits card with its behavior switches. A protocol passes its words and
 * the fields only it has.
 */
export function StreamConfigTabs({
  activeTab,
  stream,
  endpointFields,
  limitFields,
  switches,
  copy,
}: {
  activeTab: string;
  /** What `useStreamConfig` returns for this protocol's config. */
  stream: {
    config: StreamTabsConfig;
    updateConfig: (patch: Partial<StreamTabsConfig>) => void;
    extractorRows: KeyValuePair[];
    updateExtractors: (rows: KeyValuePair[]) => void;
  };
  /** The protocol's own endpoint fields, shown under the address. */
  endpointFields: ReactNode;
  /** Limits only this protocol has, shown between the timeout and the extractors. */
  limitFields?: ReactNode;
  switches: readonly (readonly [keyof SwitchConfig, string])[];
  copy: {
    endpointTitle: string;
    urlLabel: string;
    urlHint: string;
    urlPlaceholder: string;
    headersTitle: string;
    headersHint: string;
    finishHint: ReactNode;
    extractHint: string;
    extractKeyPlaceholder: string;
    extractValuePlaceholder: string;
    behaviorTitle: string;
  };
}) {
  const { config, updateConfig, extractorRows, updateExtractors } = stream;

  if (activeTab === "endpoint") {
    return (
      <div className="space-y-4">
        <FieldStackCard title={copy.endpointTitle} icon={CableCardIcon}>
          <EndpointUrlField
            label={copy.urlLabel}
            hint={copy.urlHint}
            placeholder={copy.urlPlaceholder}
            value={config.url}
            onChange={(url) => updateConfig({ url })}
          />
          {endpointFields}
        </FieldStackCard>
        <KeyValueCard
          title="Query parameters"
          icon={SlidersCardIcon}
          pairs={config.queryParams}
          onChange={(queryParams) => updateConfig({ queryParams })}
          keyPlaceholder="topic"
          valuePlaceholder="orders"
        />
      </div>
    );
  }

  if (activeTab === "headers") {
    return (
      <KeyValueCard
        title={copy.headersTitle}
        icon={SlidersCardIcon}
        field={{ label: "Headers", hint: copy.headersHint }}
        pairs={config.headers}
        onChange={(headers) => updateConfig({ headers })}
        keyPlaceholder="Authorization"
        valuePlaceholder="Bearer {{secrets.API_TOKEN}}"
      />
    );
  }

  if (activeTab === "finish") {
    return (
      <Card title="Finish trigger" icon={SettingsCardIcon} headingLevel={3}>
        <StreamFinishConditionsEditor
          conditions={config.finishConditions}
          onChange={(finishConditions) => updateConfig({ finishConditions })}
          hint={copy.finishHint}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <FieldStackCard title="Stream limits" icon={SettingsCardIcon}>
        <IntegerField
          label="Timeout (seconds)"
          hint="Set to 0 to wait until a finish trigger matches. A finish rule is required when timeout is 0."
          min={0}
          max={300}
          value={config.timeout}
          onChange={(timeout) => updateConfig({ timeout })}
        />
        {limitFields}
        <ExtractVariablesField
          hint={copy.extractHint}
          rows={extractorRows}
          onChange={updateExtractors}
          keyPlaceholder={copy.extractKeyPlaceholder}
          valuePlaceholder={copy.extractValuePlaceholder}
        />
      </FieldStackCard>
      <ConfigSwitchCard
        title={copy.behaviorTitle}
        config={config}
        updateConfig={updateConfig}
        switches={switches}
      />
    </div>
  );
}
