export const formatNodeOutputDuration = (
  durationMs: number | undefined | null,
): string | null => {
  if (
    durationMs === undefined ||
    durationMs === null ||
    Number.isNaN(Number(durationMs))
  ) {
    return null;
  }

  const safeDuration = Number(durationMs);
  if (safeDuration >= 1000) {
    return `${(safeDuration / 1000).toFixed(2)}s`;
  }

  return `${safeDuration}ms`;
};
