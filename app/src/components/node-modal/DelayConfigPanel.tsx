import { useState, type JSX } from "react";
import { Info, Shuffle, Timer, type LucideIcon } from "lucide-react";
import { Input } from "../atoms/Input";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { Notice } from "../molecules/Notice";
import { Segmented } from "../molecules/Segmented";
import { SwitchRow } from "../molecules/SwitchRow";
import type {
  DelayConfigPanelProps,
  DelayJitterConfig,
  NodeModalDelayConfig,
  NodeModalDelayTabKey,
  NodePanelDraftProps,
} from "../../types";

const DURATION_PRESETS = [100, 500, 1000, 5000, 10000, 30000];

function createCardIcon(Icon: LucideIcon) {
  return function CardIcon({ className }: { className?: string }) {
    return <Icon className={className} />;
  };
}

const InfoCardIcon = createCardIcon(Info);
const ShuffleCardIcon = createCardIcon(Shuffle);
const TimerCardIcon = createCardIcon(Timer);

function formatPresetLabel(milliseconds: number): string {
  if (milliseconds < 1000) return `${milliseconds}ms`;
  return `${milliseconds / 1000}s`;
}

function formatDuration(milliseconds: number): string {
  if (milliseconds === 1000) return "≈ 1 second";
  if (milliseconds < 1000) return `≈ ${milliseconds} milliseconds`;
  const seconds = milliseconds / 1000;
  return `≈ ${Number.isInteger(seconds) ? seconds.toFixed(0) : seconds.toFixed(1)} seconds`;
}

function normalizeNumber(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function DelayConfigPanel({
  initialConfig,
  workingDataRef,
  activeTab = "duration",
  onDraftChange,
}: DelayConfigPanelProps & NodePanelDraftProps) {
  const [duration, setDuration] = useState(initialConfig.duration ?? 1000);
  const [jitterEnabled, setJitterEnabled] = useState(
    Boolean(initialConfig.jitter),
  );
  const [jitter, setJitter] = useState<DelayJitterConfig>(
    initialConfig.jitter ?? { minMs: 100, maxMs: 500 },
  );
  const [continueOnFail, setContinueOnFail] = useState(
    initialConfig.continueOnFail ?? false,
  );

  const writeConfig = (
    nextDuration = duration,
    nextJitterEnabled = jitterEnabled,
    nextJitter = jitter,
    nextContinueOnFail = continueOnFail,
  ) => {
    const nextConfig: NodeModalDelayConfig = {
      duration: nextDuration,
      continueOnFail: nextContinueOnFail,
      ...(nextJitterEnabled ? { jitter: nextJitter } : {}),
    };
    workingDataRef.current = {
      ...workingDataRef.current,
      config: { ...nextConfig },
    };
    onDraftChange?.();
  };

  const updateDuration = (nextDuration: number) => {
    setDuration(nextDuration);
    writeConfig(nextDuration);
  };

  const updateJitter = (patch: Partial<DelayJitterConfig>) => {
    const nextJitter = { ...jitter, ...patch };
    setJitter(nextJitter);
    writeConfig(duration, jitterEnabled, nextJitter);
  };

  const renderDuration = () => (
    <div className="space-y-4">
      <Card title="Delay duration" icon={TimerCardIcon} headingLevel={3}>
        <FormField
          label="Delay (ms)"
          hint="The workflow pauses at this node before continuing."
        >
          <div className="flex items-center gap-3">
            {/* Input's own wrapper is full width; this box keeps the chip
                beside the field rather than at the row's far end. */}
            <div className="w-48 shrink-0">
              <Input
                type="number"
                value={duration}
                onChange={(event) =>
                  updateDuration(normalizeNumber(event.target.value, duration))
                }
                min="0"
                step="100"
                size="lg"
                className="font-mono text-heading"
              />
            </div>
            <span className="shrink-0 rounded-(--aw-radius-md) bg-well px-3 py-2 font-mono text-body whitespace-nowrap text-text-secondary shadow-inset">
              {formatDuration(duration)}
            </span>
          </div>
        </FormField>

        <Segmented
          ariaLabel="Duration presets"
          size="sm"
          className="mt-4"
          options={DURATION_PRESETS.map((preset) => ({
            value: String(preset),
            label: formatPresetLabel(preset),
          }))}
          value={String(duration)}
          onChange={(preset) => updateDuration(Number(preset))}
        />
      </Card>

      <Card title="Random jitter" icon={ShuffleCardIcon} flush headingLevel={3}>
        <SwitchRow
          title="Random jitter"
          description="Randomize the delay between the bounds below on each run."
          checked={jitterEnabled}
          onChange={(nextEnabled) => {
            setJitterEnabled(nextEnabled);
            writeConfig(duration, nextEnabled, jitter);
          }}
        />
        {jitterEnabled && (
          <div className="grid gap-4 px-4 pt-1 pb-3 md:grid-cols-2">
            <FormField
              label="Min (ms)"
              hint="Smallest possible randomized delay."
            >
              <Input
                type="number"
                value={jitter.minMs}
                onChange={(event) =>
                  updateJitter({
                    minMs: normalizeNumber(event.target.value, jitter.minMs),
                  })
                }
                min="0"
                step="100"
                className="font-mono"
              />
            </FormField>
            <FormField
              label="Max (ms)"
              hint="Largest possible randomized delay."
            >
              <Input
                type="number"
                value={jitter.maxMs}
                onChange={(event) =>
                  updateJitter({
                    maxMs: normalizeNumber(event.target.value, jitter.maxMs),
                  })
                }
                min="0"
                step="100"
                className="font-mono"
              />
            </FormField>
          </div>
        )}
      </Card>
    </div>
  );

  const renderSettings = () => (
    <div className="space-y-4">
      <Card
        title="Execution behavior"
        icon={InfoCardIcon}
        flush
        headingLevel={3}
      >
        <SwitchRow
          title="Continue on failure"
          description="Delay failures are usually timeout or cancellation conditions; enable this only when downstream steps can recover."
          checked={continueOnFail}
          onChange={(nextValue) => {
            setContinueOnFail(nextValue);
            writeConfig(duration, jitterEnabled, jitter, nextValue);
          }}
        />
        <div className="px-4 pt-1 pb-3">
          <Notice tone="info">
            Delays intentionally pause execution. Timeouts are external limits
            that can interrupt a run; this setting controls what happens if the
            delay node itself reports a failure.
          </Notice>
        </div>
      </Card>
    </div>
  );

  const tabRenderers: Record<NodeModalDelayTabKey, () => JSX.Element> = {
    duration: renderDuration,
    settings: renderSettings,
  };

  return <div className="space-y-4">{tabRenderers[activeTab]()}</div>;
}
