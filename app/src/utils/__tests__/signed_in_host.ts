import { WEB_PROOF_PATH } from "@shared/constants/webInterface";
import { WebSessionStore } from "../../../core/web/session_store";

/** A host's own record of its sign-ins, with one this page holds, answering the proof as the host does. */
export function signedInHost() {
  let saved: string | undefined;
  const store = new WebSessionStore({ read: () => saved, write: (state) => (saved = state) }, Date.now);
  store.setPort(80);
  const signIn = (): string => store.redeem(store.createCode())!;
  const token = signIn();
  const proof = async (path: string): Promise<Response> => {
    const url = new URL(path, "http://host.localhost");
    if (url.pathname !== WEB_PROOF_PATH) return new Response(null, { status: 404 });
    const made = store.prove(url.searchParams.get("session") ?? "", url.searchParams.get("nonce") ?? "");
    return made === null ? new Response(null, { status: 401 }) : Response.json({ proof: made });
  };
  return { token, proof, signIn, signOut: () => store.signOutAll() };
}
