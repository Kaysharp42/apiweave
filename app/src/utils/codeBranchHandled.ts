import { createGuardedLocalStorage } from "./guardedStorage";

/**
 * The code branch last answered for, per workspace and across restarts: offered
 * once, or already matched. Only a move of the code, or another code folder,
 * brings an offer back.
 */
const storage = createGuardedLocalStorage();
const key = (workspaceId: string) => `apiweave:v1:codeBranch:${workspaceId}`;

export const isHandled = (workspaceId: string, code: string): boolean =>
  storage.getItem(key(workspaceId)) === code;

export const markHandled = (workspaceId: string, code: string): void =>
  storage.setItem(key(workspaceId), code);

export const forgetHandled = (workspaceId: string): void =>
  storage.removeItem(key(workspaceId));
