import { pageStorage } from "./pageStorage";

/**
 * The code branch last answered for, per workspace and across restarts: offered
 * once, or already matched. Only a move of the code, or another code folder,
 * brings an offer back.
 */
const key = (workspaceId: string) => `apiweave:v1:codeBranch:${workspaceId}` as const;

export const isHandled = (workspaceId: string, code: string): boolean =>
  pageStorage.getItem(key(workspaceId)) === code;

export const markHandled = (workspaceId: string, code: string): void =>
  pageStorage.setItem(key(workspaceId), code);

export const forgetHandled = (workspaceId: string): void =>
  pageStorage.removeItem(key(workspaceId));
