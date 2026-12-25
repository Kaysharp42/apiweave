import { useEffect } from "react";
import { toast } from "sonner";
import { webInterface } from "../utils/apiweaveClient";
import { isWebInterface } from "../utils/isWebInterface";

/**
 * Says once per launch that the web interface moved, since a typed address or
 * bookmark now misses it. Not to a browser: its page is already at the new one.
 */
export function useWebAddressNotice(): void {
  useEffect(() => {
    if (!webInterface.isAvailable() || isWebInterface()) return;
    webInterface.getStatus().then(
      ({ url, previousUrl }) => {
        if (url === null || previousUrl === null) return;
        toast.info(`The web interface is now at ${url}`, {
          id: "web-interface-address",
          description: `It was ${previousUrl}. Open it from Settings › Web interface to sign in again.`,
          duration: 15_000,
        });
      },
      () => undefined,
    );
  }, []);
}
