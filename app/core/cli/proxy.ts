import type { NetworkConfig } from "../runner/network"

/** `--proxy`, or else the HTTPS_PROXY or HTTP_PROXY variable, and NO_PROXY. */
export function readProxy(flag: string | undefined, env: Readonly<Record<string, string | undefined>>): Pick<NetworkConfig, "proxy" | "noProxy"> {
  const proxy = flag ?? env["HTTPS_PROXY"] ?? env["https_proxy"] ?? env["HTTP_PROXY"] ?? env["http_proxy"]
  const noProxy = env["NO_PROXY"] ?? env["no_proxy"]
  if (proxy !== undefined && proxy !== "" && !(URL.canParse(proxy) && ["http:", "https:"].includes(new URL(proxy).protocol))) {
    throw new Error("the proxy must be an http:// or https:// URL")
  }
  return { ...(proxy ? { proxy } : {}), ...(noProxy ? { noProxy } : {}) }
}
