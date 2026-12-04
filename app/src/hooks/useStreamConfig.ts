import { useEffect, useState } from "react";
import type { KeyValuePair } from "@shared/types/KeyValuePair";
import { pairsToRecord, recordToPairs } from "../utils/keyValueRecord";
import type { NodeModalSseConfig } from "../types/NodeModalSseConfig";

/**
 * The working state every stream config panel (SSE, WebSocket, gRPC) shares:
 * the normalized config, mirrored into `workingDataRef` on every edit, and the
 * extractor rows, which keep blank and disabled rows the persisted map drops.
 * Both reset when the modal hands the panel a new `initialConfig`.
 */
export function useStreamConfig<
  C extends { extractors: Record<string, string> },
>(
  initialConfig: Partial<C>,
  workingDataRef: React.MutableRefObject<Record<string, unknown>>,
  defaultConfig: (config: Partial<C>) => C,
) {
  const [config, setConfig] = useState<C>(() => defaultConfig(initialConfig));
  const [extractorRows, setExtractorRows] = useState<KeyValuePair[]>(() =>
    recordToPairs(initialConfig.extractors ?? {}),
  );

  useEffect(() => {
    setConfig(defaultConfig(initialConfig));
    setExtractorRows(recordToPairs(initialConfig.extractors ?? {}));
  }, [initialConfig, defaultConfig]);

  const replaceConfig = (nextConfig: C) => {
    setConfig(nextConfig);
    workingDataRef.current = { ...workingDataRef.current, config: nextConfig };
  };
  const updateConfig = (patch: Partial<C>) =>
    replaceConfig({ ...config, ...patch });
  const updateExtractors = (pairs: KeyValuePair[]) => {
    setExtractorRows(pairs);
    updateConfig({ extractors: pairsToRecord(pairs) } as Partial<C>);
  };

  return {
    config,
    extractorRows,
    replaceConfig,
    updateConfig,
    updateExtractors,
  };
}

/** The persisted settings an SSE or WebSocket node shares, each with the default a fresh node starts from. */
export function commonStreamDefaults(
  config: Partial<
    Pick<
      NodeModalSseConfig,
      | "url"
      | "queryParams"
      | "headers"
      | "auth"
      | "timeout"
      | "sslVerify"
      | "finishConditions"
      | "continueOnFail"
      | "extractors"
    >
  >,
) {
  return {
    url: config.url ?? "",
    queryParams: config.queryParams ?? [],
    headers: config.headers ?? [],
    ...(config.auth === undefined ? {} : { auth: config.auth }),
    timeout: config.timeout ?? 30,
    sslVerify: config.sslVerify ?? true,
    finishConditions: config.finishConditions ?? [],
    continueOnFail: config.continueOnFail ?? false,
    extractors: config.extractors ?? {},
  };
}
