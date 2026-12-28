import { useEffect, useRef, useState } from "react";
import { FileText, KeyRound, Search, Waypoints } from "lucide-react";
import type { GrpcDiscoveryResult } from "@shared/types/GrpcDiscoveryResult";
import { apiweave } from "../../utils/apiweaveClient";
import { Input } from "../atoms/Input";
import { TextArea } from "../atoms/TextArea";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { Notice } from "../molecules/Notice";
import { SwitchRow } from "../molecules/SwitchRow";
import { StreamFinishConditionsEditor } from "../molecules/StreamFinishConditionsEditor";
import {
  TemplateInput,
  useTemplateAutocomplete,
} from "../molecules/TemplateAutocomplete";
import ButtonSelect from "../ButtonSelect";
import { useStreamConfig } from "../../hooks/useStreamConfig";
import { pairsToRecord, recordToPairs } from "../../utils/keyValueRecord";
import { createCardIcon } from "./createCardIcon";
import { GrpcProtoFilesEditor } from "./GrpcProtoFilesEditor";
import { KeyValueCard } from "./KeyValueCard";
import {
  ConfigSwitchCard,
  ExtractVariablesField,
  IntegerField,
  SettingsCardIcon,
  SlidersCardIcon,
} from "./StreamPanelCards";
import type { AuthConfig } from "@shared/types/AuthConfig";
import type {
  GrpcConfigPanelProps,
  KeyValuePair,
  NodeModalGrpcConfig,
  SelectOption,
} from "../../types";
import { offers } from "../../utils/offers";

const WaypointsCardIcon = createCardIcon(Waypoints);
const FileCardIcon = createCardIcon(FileText);
const KeyCardIcon = createCardIcon(KeyRound);

const CALL_TYPE_OPTIONS: SelectOption[] = [
  { label: "Unary", value: "unary" },
  { label: "Server streaming", value: "server-streaming" },
];

const SCHEMA_SOURCE_OPTIONS: SelectOption[] = [
  { label: "Server reflection", value: "reflection" },
  { label: "Proto files", value: "proto" },
];

const AUTH_OPTIONS: SelectOption[] = [
  { label: "None", value: "none" },
  { label: "Bearer token", value: "bearer" },
  { label: "API key (metadata)", value: "apiKey" },
];

const EMPTY_MESSAGE = "{}";

function defaultConfig(
  config: Partial<NodeModalGrpcConfig>,
): NodeModalGrpcConfig {
  return {
    callType: config.callType ?? "unary",
    target: config.target ?? "",
    tls: config.tls ?? false,
    sslVerify: config.sslVerify ?? true,
    service: config.service ?? "",
    method: config.method ?? "",
    message: config.message ?? EMPTY_MESSAGE,
    metadata: config.metadata ?? [],
    ...(config.auth === undefined ? {} : { auth: config.auth }),
    deadline: config.deadline ?? 30,
    schemaSource: config.schemaSource ?? "reflection",
    protoFiles: config.protoFiles ?? {},
    continueOnFail: config.continueOnFail ?? false,
    ...(config.expectedStatus === undefined
      ? {}
      : { expectedStatus: config.expectedStatus }),
    maxMessages: config.maxMessages ?? 1000,
    finishConditions: config.finishConditions ?? [],
    extractors: config.extractors ?? {},
  };
}

export function GrpcConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab,
}: GrpcConfigPanelProps) {
  const {
    config,
    extractorRows,
    replaceConfig,
    updateConfig,
    updateExtractors,
  } = useStreamConfig(initialConfig, workingDataRef, defaultConfig);
  const [protoRows, setProtoRows] = useState<KeyValuePair[]>(() =>
    recordToPairs(initialConfig.protoFiles ?? {}),
  );
  const [discovery, setDiscovery] = useState<GrpcDiscoveryResult | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  // The skeleton the message was last filled with: a message still equal to it is safe to replace.
  const generatedSkeleton = useRef<string | null>(null);

  useEffect(() => {
    setProtoRows(recordToPairs(initialConfig.protoFiles ?? {}));
    setDiscovery(null);
    setDiscoveryError(null);
  }, [initialConfig]);

  const messageAutocomplete = useTemplateAutocomplete<HTMLTextAreaElement>(
    config.message,
    (message) => updateConfig({ message }),
  );

  const updateProtoRows = (rows: KeyValuePair[]) => {
    setProtoRows(rows);
    updateConfig({ protoFiles: pairsToRecord(rows) });
  };

  const discover = async () => {
    setDiscovering(true);
    setDiscoveryError(null);
    try {
      const result = await apiweave.grpc.discover(
        config.schemaSource === "proto"
          ? { schemaSource: "proto", protoFiles: pairsToRecord(protoRows) }
          : {
              schemaSource: "reflection",
              target: config.target,
              tls: config.tls,
              sslVerify: config.sslVerify,
            },
      );
      setDiscovery(result);
      if (result.services.length === 0)
        setDiscoveryError("The schema has no services.");
    } catch (error) {
      setDiscovery(null);
      setDiscoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDiscovering(false);
    }
  };

  /** The methods the chosen call type can invoke: unary, or server streaming (never client streaming). */
  const callableMethods = (service: string) =>
    discovery?.services
      .find((candidate) => candidate.name === service)
      ?.methods.filter((method) =>
        config.callType === "server-streaming"
          ? method.responseStreaming && !method.requestStreaming
          : !method.requestStreaming && !method.responseStreaming,
      ) ?? [];

  const skeletonOf = (service: string, method: string): string | undefined =>
    discovery?.services
      .find((candidate) => candidate.name === service)
      ?.methods.find((candidate) => candidate.name === method)?.requestSkeleton;

  const chooseMethod = (service: string, method: string) => {
    const skeleton = skeletonOf(service, method);
    const replaceable =
      config.message.trim() === "" ||
      config.message.trim() === EMPTY_MESSAGE ||
      config.message === generatedSkeleton.current;
    if (skeleton !== undefined && replaceable) {
      generatedSkeleton.current = skeleton;
      updateConfig({ service, method, message: skeleton });
    } else {
      updateConfig({ service, method });
    }
  };

  const chooseService = (service: string) => {
    const first = callableMethods(service)[0]?.name ?? "";
    chooseMethod(service, first);
  };

  const serviceOptions: SelectOption[] = (discovery?.services ?? []).map(
    (service) => ({ label: service.name, value: service.name }),
  );
  const methodOptions: SelectOption[] = callableMethods(config.service).map(
    (method) => ({ label: method.name, value: method.name }),
  );

  const updateAuth = (auth: AuthConfig) => updateConfig({ auth });
  const authType =
    config.auth?.type === "bearer" || config.auth?.type === "apiKey"
      ? config.auth.type
      : "none";

  if (activeTab === "endpoint") {
    return (
      <div className="space-y-4">
        <Card title="Server" icon={WaypointsCardIcon} flush headingLevel={3}>
          <div className="px-4 pt-2 pb-1">
            <FormField
              label="Target"
              hint="host:port. Reflection discovery needs the address written out; a placeholder is only filled in when the call runs."
            >
              <TemplateInput
                value={config.target}
                onValueChange={(target) => updateConfig({ target })}
                placeholder="localhost:50051"
                className="font-mono"
              />
            </FormField>
          </div>
          <SwitchRow
            title="Use TLS"
            description={offers("certificates") ? "Uses the CA and client certificate configured in Settings > Network." : "Uses the certificates trusted in Settings > Network."}
            checked={config.tls}
            onChange={(next) => updateConfig({ tls: next })}
          />
        </Card>
        <Card title="Schema" icon={FileCardIcon} headingLevel={3}>
          <div className="space-y-4">
            <FormField label="Schema source">
              <ButtonSelect
                label="Schema source"
                options={SCHEMA_SOURCE_OPTIONS}
                value={config.schemaSource}
                onChange={(schemaSource) => {
                  setDiscovery(null);
                  setDiscoveryError(null);
                  updateConfig({
                    schemaSource:
                      schemaSource === "proto" ? "proto" : "reflection",
                  });
                }}
              />
            </FormField>
            {config.schemaSource === "proto" && (
              <GrpcProtoFilesEditor
                rows={protoRows}
                onChange={updateProtoRows}
              />
            )}
            <Button
              variant="primary"
              size="sm"
              icon={<Search className="h-4 w-4" />}
              loading={discovering}
              onClick={() => void discover()}
            >
              Discover
            </Button>
            {discoveryError !== null && (
              <Notice tone="error">{discoveryError}</Notice>
            )}
          </div>
        </Card>
        <Card title="Method" icon={WaypointsCardIcon} headingLevel={3}>
          <div className="space-y-4">
            <FormField
              label="Call type"
              hint="Server streaming opens a stream: the Ready output fires once the call is accepted, and the Complete output fires when it closes."
            >
              <ButtonSelect
                label="Call type"
                options={CALL_TYPE_OPTIONS}
                value={config.callType}
                onChange={(callType) =>
                  updateConfig({
                    callType: callType as NodeModalGrpcConfig["callType"],
                  })
                }
              />
            </FormField>
            {discovery !== null && discovery.services.length > 0 ? (
              <>
                <FormField label="Service">
                  <ButtonSelect
                    label="Service"
                    options={serviceOptions}
                    value={config.service}
                    onChange={chooseService}
                    placeholder="Choose a service"
                    buttonClass="font-mono"
                  />
                </FormField>
                <FormField
                  label="Method"
                  hint={
                    config.callType === "server-streaming"
                      ? "Only server-streaming methods are listed."
                      : "Only unary methods are listed."
                  }
                >
                  <ButtonSelect
                    label="Method"
                    options={methodOptions}
                    value={config.method}
                    onChange={(method) => chooseMethod(config.service, method)}
                    placeholder="Choose a method"
                    buttonClass="font-mono"
                  />
                </FormField>
              </>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  label="Service"
                  hint="Run Discover to pick from a list."
                >
                  <Input
                    value={config.service}
                    onChange={(event) =>
                      updateConfig({ service: event.target.value })
                    }
                    placeholder="helloworld.Greeter"
                    className="font-mono"
                  />
                </FormField>
                <FormField label="Method">
                  <Input
                    value={config.method}
                    onChange={(event) =>
                      updateConfig({ method: event.target.value })
                    }
                    placeholder={
                      config.callType === "server-streaming"
                        ? "Watch"
                        : "SayHello"
                    }
                    className="font-mono"
                  />
                </FormField>
              </div>
            )}
          </div>
        </Card>
      </div>
    );
  }

  if (activeTab === "message") {
    const skeleton = skeletonOf(config.service, config.method);
    return (
      <Card title="Request message" icon={FileCardIcon} headingLevel={3}>
        <FormField
          label="Message (JSON)"
          hint="Field names as written in the .proto. Supports variables and secrets; int64 values may be strings, bytes are base64."
        >
          <TextArea
            {...messageAutocomplete.props}
            rows={16}
            className="h-96 resize-none font-mono"
          />
          {messageAutocomplete.list}
        </FormField>
        {skeleton !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              generatedSkeleton.current = skeleton;
              updateConfig({ message: skeleton });
            }}
          >
            Reset to skeleton
          </Button>
        )}
      </Card>
    );
  }

  if (activeTab === "metadata") {
    return (
      <div className="space-y-4">
        <KeyValueCard
          title="Metadata"
          icon={KeyCardIcon}
          field={{
            label: "Metadata",
            hint: "gRPC's headers. Keys are sent in lowercase; a key ending in -bin takes base64.",
          }}
          pairs={config.metadata}
          onChange={(metadata) => updateConfig({ metadata })}
          keyPlaceholder="x-request-id"
          valuePlaceholder="{{uuid()}}"
        />
        <Card title="Auth" icon={KeyCardIcon} headingLevel={3}>
          <div className="space-y-4">
            <FormField label="Type">
              <ButtonSelect
                label="Type"
                options={AUTH_OPTIONS}
                value={authType}
                onChange={(type) => {
                  if (type === "bearer")
                    updateAuth({
                      type: "bearer",
                      bearer: { token: config.auth?.bearer?.token ?? "" },
                    });
                  else if (type === "apiKey")
                    updateAuth({
                      type: "apiKey",
                      apiKey: {
                        key: config.auth?.apiKey?.key ?? "",
                        value: config.auth?.apiKey?.value ?? "",
                        addTo: "header",
                      },
                    });
                  else updateConfig({ auth: { type: "none" } });
                }}
              />
            </FormField>
            {authType === "bearer" && (
              <FormField
                label="Bearer token"
                hint="Sent as authorization metadata."
              >
                <TemplateInput
                  value={config.auth?.bearer?.token ?? ""}
                  onValueChange={(token) =>
                    updateAuth({ type: "bearer", bearer: { token } })
                  }
                  placeholder="{{secrets.API_TOKEN}}"
                  className="font-mono"
                />
              </FormField>
            )}
            {authType === "apiKey" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Metadata key">
                  <Input
                    value={config.auth?.apiKey?.key ?? ""}
                    onChange={(event) =>
                      updateAuth({
                        type: "apiKey",
                        apiKey: {
                          key: event.target.value,
                          value: config.auth?.apiKey?.value ?? "",
                          addTo: "header",
                        },
                      })
                    }
                    placeholder="x-api-key"
                    className="font-mono"
                  />
                </FormField>
                <FormField label="Value">
                  <TemplateInput
                    value={config.auth?.apiKey?.value ?? ""}
                    onValueChange={(value) =>
                      updateAuth({
                        type: "apiKey",
                        apiKey: {
                          key: config.auth?.apiKey?.key ?? "",
                          value,
                          addTo: "header",
                        },
                      })
                    }
                    placeholder="{{secrets.API_KEY}}"
                    className="font-mono"
                  />
                </FormField>
              </div>
            )}
          </div>
        </Card>
      </div>
    );
  }

  if (activeTab === "finish") {
    return (
      <Card title="Finish trigger" icon={SlidersCardIcon} headingLevel={3}>
        <div className="space-y-4">
          {config.callType !== "server-streaming" && (
            <Notice tone="info">
              Finish rules close a server-streaming call. A unary call ends on
              its own, so these rules are unused.
            </Notice>
          )}
          <StreamFinishConditionsEditor
            conditions={config.finishConditions}
            onChange={(finishConditions) => updateConfig({ finishConditions })}
            hint={
              <>
                The call closes when every rule matches the same response. Paths
                read the decoded message, for example{" "}
                <code className="font-mono">status</code> or a JSONPath such as{" "}
                <code className="font-mono">$.items[0].done</code>.
              </>
            }
          />
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card title="Call settings" icon={SettingsCardIcon} headingLevel={3}>
        <div className="space-y-4">
          <IntegerField
            label="Deadline (seconds)"
            hint={
              config.callType === "server-streaming"
                ? "Bounds the whole call, so it is also the listener's timeout."
                : undefined
            }
            min={1}
            max={3600}
            value={config.deadline}
            onChange={(deadline) => updateConfig({ deadline })}
          />
          {config.callType === "server-streaming" && (
            <IntegerField
              label="Max responses"
              hint="The most responses retained. Without finish rules, reaching this limit closes the call."
              min={1}
              max={1000}
              value={config.maxMessages}
              onChange={(maxMessages) => updateConfig({ maxMessages })}
            />
          )}
          <FormField
            label="Expected status"
            hint="A gRPC code name such as NOT_FOUND. Empty expects OK; any other status fails the node."
          >
            <Input
              value={config.expectedStatus ?? ""}
              onChange={(event) => {
                const nextConfig = { ...config };
                if (event.target.value)
                  nextConfig.expectedStatus = event.target.value.toUpperCase();
                else delete nextConfig.expectedStatus;
                replaceConfig(nextConfig);
              }}
              placeholder="OK"
              className="max-w-60 font-mono"
            />
          </FormField>
          <ExtractVariablesField
            hint="Map a variable name to a path such as response.body.id or response.trailers.x-id."
            rows={extractorRows}
            onChange={updateExtractors}
            keyPlaceholder="orderId"
            valuePlaceholder="response.body.order_id"
          />
        </div>
      </Card>
      <ConfigSwitchCard
        title="Call behavior"
        config={config}
        updateConfig={updateConfig}
        switches={[
          ["sslVerify", "Verify TLS certificates"],
          ["continueOnFail", "Continue if the call fails"],
        ]}
      />
    </div>
  );
}
