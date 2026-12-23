import { MessageSquare } from "lucide-react";
import { Input } from "../atoms/Input";
import { TemplateInput } from "../molecules/TemplateAutocomplete";
import { Button } from "../atoms/Button";
import ButtonSelect from "../ButtonSelect";
import { FormField } from "../molecules/FormField";
import { Notice } from "../molecules/Notice";
import {
  commonStreamDefaults,
  useStreamConfig,
} from "../../hooks/useStreamConfig";
import { patchAt, removeAt } from "../../utils/listEdits";
import { createCardIcon } from "./createCardIcon";
import {
  FieldStackCard,
  IntegerField,
  StreamConfigTabs,
} from "./StreamPanelCards";
import type {
  NodeModalWebsocketConfig,
  SelectOption,
  WebsocketConfigPanelProps,
} from "../../types";

const MessageCardIcon = createCardIcon(MessageSquare);

type WebsocketMessage = NodeModalWebsocketConfig["messages"][number];

function defaultConfig(
  config: Partial<NodeModalWebsocketConfig>,
): NodeModalWebsocketConfig {
  return {
    ...commonStreamDefaults(config),
    subprotocols: config.subprotocols ?? [],
    messages: config.messages ?? [],
    maxMessages: config.maxMessages ?? 1,
  };
}

const MESSAGE_TYPE_OPTIONS: SelectOption[] = [
  { label: "text", value: "text" },
  { label: "binary", value: "binary" },
];

function emptyMessage(): WebsocketMessage {
  return { data: "", type: "text" };
}

/** The message with its delay set, or dropped when the field holds no whole number of ms. */
function withDelay(message: WebsocketMessage, input: string): WebsocketMessage {
  const parsed = Number.parseInt(input, 10);
  const withoutDelay: WebsocketMessage = {
    data: message.data,
    type: message.type,
  };
  return Number.isInteger(parsed) && parsed >= 0
    ? { ...withoutDelay, delayMs: parsed }
    : withoutDelay;
}

function OutboundMessageRow({
  message,
  onChange,
  onRemove,
}: {
  message: WebsocketMessage;
  onChange: (message: WebsocketMessage) => void;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-3 rounded-(--aw-radius-md) bg-well p-3 shadow-inset">
      <FormField label="Data">
        <TemplateInput
          value={message.data}
          onValueChange={(data) => onChange({ ...message, data })}
          placeholder='{"action":"subscribe"}'
          className="font-mono"
        />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Type">
          <ButtonSelect
            label="Type"
            options={MESSAGE_TYPE_OPTIONS}
            value={message.type}
            onChange={(type) =>
              onChange({ ...message, type: type as "text" | "binary" })
            }
            buttonClass="font-mono"
          />
        </FormField>
        <FormField label="Delay before send (ms)" hint="Optional.">
          <Input
            type="number"
            min={0}
            max={300000}
            value={message.delayMs ?? ""}
            onChange={(event) =>
              onChange(withDelay(message, event.target.value))
            }
            placeholder="0"
            className="max-w-40 font-mono"
          />
        </FormField>
      </div>
      <Button variant="ghost" intent="error" size="xs" onClick={onRemove}>
        Remove message
      </Button>
    </div>
  );
}

function OutboundMessagesCard({
  messages,
  onChange,
}: {
  messages: WebsocketMessage[];
  onChange: (messages: WebsocketMessage[]) => void;
}) {
  return (
    <FieldStackCard title="Outbound messages" icon={MessageCardIcon}>
      <Notice tone="info">
        Messages are sent in order once the connection is open. A binary message
        sends the base64 <code className="font-mono">data</code>.
      </Notice>
      {messages.map((message, index) => (
        <OutboundMessageRow
          key={index}
          message={message}
          onChange={(next) => onChange(patchAt(messages, index, next))}
          onRemove={() => onChange(removeAt(messages, index))}
        />
      ))}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => onChange([...messages, emptyMessage()])}
      >
        Add message
      </Button>
    </FieldStackCard>
  );
}

export function WebsocketConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab,
}: WebsocketConfigPanelProps) {
  const stream = useStreamConfig(initialConfig, workingDataRef, defaultConfig);
  const { config, updateConfig } = stream;

  if (activeTab === "messages") {
    return (
      <OutboundMessagesCard
        messages={config.messages}
        onChange={(messages) => updateConfig({ messages })}
      />
    );
  }

  const finishHint = (
    <>
      The connection closes when every rule matches the same message. Use{" "}
      <code className="font-mono">data.status</code> for JSON message data, or{" "}
      <code className="font-mono">data</code> and{" "}
      <code className="font-mono">type</code> for the raw message.
    </>
  );

  return (
    <StreamConfigTabs
      activeTab={activeTab}
      stream={stream}
      endpointFields={
        <FormField
          label="Subprotocols"
          hint="Optional, comma-separated. Each is requested in the handshake."
        >
          <Input
            value={config.subprotocols.join(", ")}
            onChange={(event) =>
              updateConfig({
                subprotocols: event.target.value
                  .split(",")
                  .map((value) => value.trim())
                  .filter(Boolean),
              })
            }
            placeholder="graphql-transport-ws"
            className="font-mono"
          />
        </FormField>
      }
      limitFields={
        <IntegerField
          label="Messages to collect"
          hint="The connection closes as soon as this many incoming messages arrive."
          min={1}
          max={100}
          value={config.maxMessages}
          onChange={(maxMessages) => updateConfig({ maxMessages })}
        />
      }
      switches={[
        ["sslVerify", "Verify TLS certificates"],
        ["continueOnFail", "Continue if socket test fails"],
      ]}
      copy={{
        endpointTitle: "WebSocket endpoint",
        urlLabel: "WebSocket URL",
        urlHint: "ws:// or wss://. Supports variables and secrets.",
        urlPlaceholder: "wss://{{env.HOST}}/socket",
        headersTitle: "Handshake headers",
        headersHint:
          "Use Authorization and {{secrets.NAME}} references for authenticated sockets.",
        finishHint,
        extractHint:
          "Map a variable name to a path such as response.body.messages[0].data.",
        extractKeyPlaceholder: "messagePayload",
        extractValuePlaceholder: "response.body.messages[0].data",
        behaviorTitle: "Stream behavior",
      }}
    />
  );
}
