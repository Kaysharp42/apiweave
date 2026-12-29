import type { ConnectionFailure } from "./ConnectionFailure";

/** What a page that lost its host learns about whoever answers at its address now. */
export type HostAnswer = "proven" | "restarted" | ConnectionFailure;
