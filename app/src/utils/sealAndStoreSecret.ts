import { encryptSecretValue } from "./encryptSecretValue";
import {
  fetchScopedPublicKey,
  postScopedEncryptedSecret,
} from "../hooks/useSecretValues";
import type { SecretScopeType } from "../types/SecretScopeType";

interface SealAndStoreInput {
  scopeType: SecretScopeType;
  scopeId: string;
  workspaceId: string | undefined;
  name: string;
  value: string;
}

/**
 * Fetch the scope's public key, seal `value` with libsodium sealed-box and
 * store the sealed bytes. `setPlaintext` is called with "" as soon as the
 * plaintext is no longer needed, so the caller drops it from state before the
 * write.
 *
 * Resolves to `null` once stored, or to "<step>: <reason>" naming the step
 * that failed.
 */
export async function sealAndStoreSecret(
  input: SealAndStoreInput,
  setPlaintext: (value: string) => void,
): Promise<string | null> {
  const { scopeType, scopeId, workspaceId, name, value } = input;
  let step = "Failed to fetch encryption key";
  try {
    const publicKeyInfo = await fetchScopedPublicKey(
      scopeType,
      scopeId,
      workspaceId,
    );

    step = "Failed to encrypt secret value";
    const sealed = await encryptSecretValue(value, {
      keyId: publicKeyInfo.keyId,
      publicKey: publicKeyInfo.publicKey,
      algorithm: "libsodium-sealed-box",
    });
    setPlaintext("");

    step = "Failed to save secret";
    await postScopedEncryptedSecret({
      scopeType,
      scopeId,
      ...(workspaceId ? { workspaceId } : {}),
      name,
      sealed,
      keyId: publicKeyInfo.keyId,
    });
    return null;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return `${step}: ${reason}`;
  }
}
