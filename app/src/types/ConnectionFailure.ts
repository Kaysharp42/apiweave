/** Why asking to connect again did not: nothing answered, something else did, the sign-in was refused, or the browser cannot check. */
export type ConnectionFailure = "silent" | "other" | "refused" | "unchecked";
