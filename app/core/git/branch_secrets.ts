import type { EnvironmentRepository, SecretRepository } from "../repositories"

/** The names of the secrets with a value on this computer for a workspace, its environments'' included. Names only. */
export function secretNamesWithValue(secrets: SecretRepository, environments: EnvironmentRepository, workspaceId: string): Set<string> {
  const scopes = [
    { type: "workspace" as const, id: workspaceId },
    ...environments.listByWorkspace(workspaceId).items.map(({ environmentId }) => ({ type: "environment" as const, id: environmentId })),
  ]
  return new Set(
    scopes.flatMap(({ type, id }) =>
      secrets
        .listByScope(type, id)
        .filter(({ name }) => secrets.getCiphertext(type, id, name) !== null)
        .map(({ name }) => name),
    ),
  )
}
