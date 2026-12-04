import { Input } from "../atoms/Input";
import { FormField } from "../molecules/FormField";
import {
  commonStreamDefaults,
  useStreamConfig,
} from "../../hooks/useStreamConfig";
import { IntegerField, StreamConfigTabs } from "./StreamPanelCards";
import type { NodeModalSseConfig, SseConfigPanelProps } from "../../types";

function defaultConfig(
  config: Partial<NodeModalSseConfig>,
): NodeModalSseConfig {
  return {
    ...commonStreamDefaults(config),
    followRedirects: config.followRedirects ?? true,
    ...(config.eventType === undefined ? {} : { eventType: config.eventType }),
    maxEvents: config.maxEvents ?? 1,
  };
}

export function SseConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab,
}: SseConfigPanelProps) {
  const stream = useStreamConfig(initialConfig, workingDataRef, defaultConfig);
  const { config, replaceConfig, updateConfig } = stream;

  const updateEventType = (value: string) => {
    const nextConfig = { ...config };
    if (value) nextConfig.eventType = value;
    else delete nextConfig.eventType;
    replaceConfig(nextConfig);
  };

  const finishHint = (
    <>
      The listener closes when every rule matches the same event. Use{" "}
      <code className="font-mono">data.status</code> for JSON event data, or{" "}
      <code className="font-mono">data</code>,{" "}
      <code className="font-mono">event</code>, and{" "}
      <code className="font-mono">id</code> for event fields.
    </>
  );

  return (
    <StreamConfigTabs
      activeTab={activeTab}
      stream={stream}
      endpointFields={
        <>
          <FormField
            label="Event type"
            hint="Optional exact filter for the SSE event field. Other events are ignored."
          >
            <Input
              value={config.eventType ?? ""}
              onChange={(event) => updateEventType(event.target.value)}
              placeholder="order.updated"
              className="font-mono"
            />
          </FormField>
          <IntegerField
            label="Events to collect"
            hint="The connection closes as soon as this many matching events arrive."
            min={1}
            max={100}
            value={config.maxEvents}
            onChange={(maxEvents) => updateConfig({ maxEvents })}
          />
        </>
      }
      switches={[
        ["followRedirects", "Follow redirects"],
        ["sslVerify", "Verify TLS certificates"],
        ["continueOnFail", "Continue if stream test fails"],
      ]}
      copy={{
        endpointTitle: "Stream endpoint",
        urlLabel: "SSE URL",
        urlHint:
          "Uses GET with Accept: text/event-stream. Supports variables and secrets.",
        urlPlaceholder: "{{env.BASE_URL}}/events",
        headersTitle: "Request headers",
        headersHint:
          "Use Authorization and {{secrets.NAME}} references for authenticated streams.",
        finishHint,
        extractHint:
          "Map a variable name to a path such as response.body.events[0].data.",
        extractKeyPlaceholder: "eventPayload",
        extractValuePlaceholder: "response.body.events[0].data",
        behaviorTitle: "Stream behavior",
      }}
    />
  );
}
