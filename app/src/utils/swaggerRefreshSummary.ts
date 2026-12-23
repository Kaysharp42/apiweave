import type { SwaggerRefreshStats } from "@shared/types/SwaggerRefreshStats";

interface SwaggerRefreshSummary {
  successMessage: string;
  warningMessage: string | null;
}

export function buildSwaggerRefreshSummary(
  stats: SwaggerRefreshStats,
): SwaggerRefreshSummary {
  const { totalEndpoints, definitionCount, failedDefinitionCount } = stats;

  // Only a multi-definition Swagger UI makes the source count news; naming it
  // for a single spec would only lengthen the message.
  const fromDefinitions =
    definitionCount > 1 ? ` from ${definitionCount} definitions` : "";

  const successMessage = `Swagger refreshed: ${totalEndpoints} endpoint${totalEndpoints === 1 ? "" : "s"}${fromDefinitions}.`;

  const warningMessage =
    failedDefinitionCount > 0
      ? `Swagger refresh partial: ${failedDefinitionCount} definition${failedDefinitionCount === 1 ? "" : "s"} failed to import.`
      : null;

  return {
    successMessage,
    warningMessage,
  };
}
