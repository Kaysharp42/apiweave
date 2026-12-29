/** Why asking to connect again did not: nothing answered, something else did, or the sign-in was refused. */
export type ConnectionFailure = "silent" | "other" | "refused";
