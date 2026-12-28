import type { PageKey } from "@shared/constants/pageMemory";

/** Where the page remembers things, by the keys it has: no call throws, and the keys can be listed. */
export interface PageStorage {
  readonly getItem: (key: PageKey) => string | null;
  readonly setItem: (key: PageKey, value: string) => void;
  readonly removeItem: (key: PageKey) => void;
  readonly keys: () => string[];
}
