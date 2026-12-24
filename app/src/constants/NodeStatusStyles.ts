import { Check, Loader2, Minus, RotateCw, X } from "lucide-react";
import type { NodeStatus } from "../types/NodeStatus";
import type { NodeStatusStyle } from "../types/NodeStatusStyle";

/** One definition of each run state's look, shared by steps and chapter cards. */
export const NODE_STATUS_STYLES: Readonly<Record<NodeStatus, NodeStatusStyle>> = {
  idle: {
    border: "border-transparent",
    glow: null,
    glowMotion: "",
    glowRest: "",
    icon: null,
    iconClass: "",
    ariaLabel: "Idle",
    surface: "bg-surface-raised",
    handleColor: null,
  },
  running: {
    border: "border-[color-mix(in_srgb,var(--aw-status-running)_70%,transparent)]",
    glow: "shadow-glow-running",
    // Opacity on a dedicated layer — never box-shadow on the node itself.
    glowMotion: "animate-node-breathe motion-reduce:animate-none",
    glowRest: "opacity-100",
    icon: Loader2,
    iconClass: "animate-spin motion-reduce:animate-none text-status-running",
    ariaLabel: "Running",
    surface:
      "bg-[color-mix(in_srgb,var(--aw-status-running)_var(--aw-node-wash),var(--aw-surface-raised))]",
    handleColor: "var(--aw-status-running)",
  },
  success: {
    border: "border-[color-mix(in_srgb,var(--aw-status-success)_40%,transparent)]",
    glow: "shadow-glow-success",
    // Success settles: the layer starts hidden and the animation drives 1 → 0
    // over 600ms. Under reduced motion the animation is off and the resting
    // opacity-0 leaves a calm, unlit node — which is the correct end state.
    glowMotion: "animate-node-settle motion-reduce:animate-none",
    glowRest: "opacity-0",
    icon: Check,
    iconClass: "text-status-success",
    ariaLabel: "Success",
    surface: "bg-surface-raised",
    handleColor: "var(--aw-status-success)",
  },
  error: {
    border: "border-[color-mix(in_srgb,var(--aw-status-error)_70%,transparent)]",
    // Failure persists. On a finished canvas the only lit thing is what broke.
    glow: "shadow-glow-error",
    glowMotion: "",
    glowRest: "opacity-100",
    icon: X,
    iconClass: "text-status-error",
    ariaLabel: "Error",
    surface:
      "bg-[color-mix(in_srgb,var(--aw-status-error)_var(--aw-node-wash),var(--aw-surface-raised))]",
    handleColor: "var(--aw-status-error)",
  },
  warning: {
    border: "border-[color-mix(in_srgb,var(--aw-status-warning)_70%,transparent)]",
    glow: "shadow-glow-warning",
    glowMotion: "",
    glowRest: "opacity-100",
    icon: RotateCw,
    iconClass: "text-status-warning",
    ariaLabel: "Warning",
    surface:
      "bg-[color-mix(in_srgb,var(--aw-status-warning)_var(--aw-node-wash),var(--aw-surface-raised))]",
    handleColor: "var(--aw-status-warning)",
  },
  skipped: {
    border: "border-transparent",
    glow: null,
    glowMotion: "",
    glowRest: "",
    // Never a check. A skipped node did not succeed.
    icon: Minus,
    iconClass: "text-(--aw-node-text-muted)",
    ariaLabel: "Skipped",
    surface: "bg-surface-raised",
    handleColor: null,
  },
};
