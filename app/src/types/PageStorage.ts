import type { GuardedStorage } from "./GuardedStorage";

/** Where the page remembers things: no call throws, and the keys can be listed. */
export interface PageStorage extends GuardedStorage {
  keys: () => string[];
}
