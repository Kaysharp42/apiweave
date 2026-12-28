import type { PageKey } from "@shared/constants/pageMemory";
import { createJSONStorage, type StateStorage } from "zustand/middleware";
import type { PageStorage } from "../types";
import { apiweave } from "./apiweaveClient";
import { createGuardedLocalStorage } from "./guardedStorage";
import { isWebInterface } from "./isWebInterface";
import { requireWebSession } from "./webSession";

/**
 * The values are here before anything reads them, and each change goes back in
 * one call. Two open pages do not see each other's changes
 * until they load again, and the last write of a key wins. A change that cannot
 * be sent holds in this page only.
 */
function hostKept(values: Record<string, string>): PageStorage {
  const kept = new Map(Object.entries(values));
  let sent: Promise<unknown> = Promise.resolve();
  const send = (key: string, value: string | null): void => {
    // One after the other, so that the last write of a key is the last to arrive.
    sent = sent
      .then(() => apiweave.app.remember(key, value))
      .catch(() => undefined);
  };
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      if (kept.get(key) === value) return;
      kept.set(key, value);
      send(key, value);
    },
    removeItem: (key) => {
      if (kept.delete(key)) send(key, null);
    },
    keys: () => [...kept.keys()],
  };
}

function browserKept(): PageStorage {
  return {
    ...createGuardedLocalStorage(),
    keys: () => {
      try {
        return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!);
      } catch {
        return [];
      }
    },
  };
}

// A browser is signed in here, not in `main.tsx`: stores read as they are
// imported, so what a host remembers has to be here before the first of them.
const remembered = isWebInterface() ? await requireWebSession() : null;

/** What the page remembers: kept by the browser, unless the host does. */
export const pageStorage: PageStorage =
  remembered === null ? browserKept() : hostKept(remembered);

/** The `persist` options of a store kept in the page's memory. zustand takes any text for the name, so it is checked here. */
export function keptAs<S>(name: PageKey) {
  return { name, storage: createJSONStorage<S>(() => pageStorage as StateStorage) };
}
