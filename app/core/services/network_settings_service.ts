import path from "node:path"
import type { NetworkSettings } from "@shared/types/NetworkSettings"
import type { NetworkSettingsState } from "@shared/types/NetworkSettingsState"
import { NetworkSettingsSchema, NetworkSettingsUpdateSchema } from "@shared/zod-schemas/NetworkSettingsSchema"
import type { AppSettingsRepository } from "../repositories"
import { decrypt, encrypt } from "../secrets/crypto"
import { ValidationError } from "../ipc/errors"
import { getLogger } from "../logging/logger"
import { loadCaCertificates, loadClientCertificate, type NetworkConfig } from "../runner/network"

const log = getLogger("network-settings")

const SETTINGS_KEY = "network.settings"
const PROXY_PASSWORD_KEY = "network.proxyPassword"
const PASSPHRASE_PREFIX = "network.passphrase."
/** Says what is wrong to a caller that is told no path. */
const STORED_CERTIFICATE_PROBLEM = "A stored certificate no longer loads."

/** Trust the OS store out of the box: a corporate CA installed there then just works. */
export const DEFAULT_NETWORK_SETTINGS: NetworkSettings = {
  proxyUrl: "",
  proxyBypass: "localhost,127.0.0.1,[::1]",
  proxyUsername: "",
  useSystemCa: true,
  caCertificateFiles: [],
  clientCertificates: [],
}

interface Credentials {
  readonly proxyPassword: string | undefined
  readonly passphrases: ReadonlyMap<string, string>
}

/**
 * Settings > Network: the proxy, trusted CAs and client certificates the
 * runner uses, stored in `app_settings`. Machine-wide, like the OS proxy
 * settings, so the proxy password and certificate passphrases are not
 * workspace secrets: each is sealed on its own (AES-GCM under the secrets
 * master key, bound to its row) and is never returned — the state says only
 * whether one is stored.
 *
 * Certificate files are referenced by path and read when the settings are
 * applied; nothing here is ever part of a workflow or an export.
 */
export class NetworkSettingsService {
  public constructor(
    private readonly settings: AppSettingsRepository,
    private readonly masterKek: Uint8Array,
    /** False: who calls may name no certificate file, and is told of none that is set here. */
    private readonly takesPaths: boolean,
  ) {}

  public state(): NetworkSettingsState {
    const settings = this.stored()
    const credentials = this.credentials(settings)
    const problem = this.problem(settings, credentials)
    return {
      settings: this.takesPaths ? settings : { ...settings, caCertificateFiles: [], clientCertificates: [] },
      proxyPasswordSet: credentials.proxyPassword !== undefined,
      passphraseSet: this.takesPaths ? [...credentials.passphrases.keys()] : [],
      problem,
    }
  }

  /** The stored settings, loaded. Throws when a file is missing or unusable and the caller may name one. */
  public config(): NetworkConfig {
    const settings = this.stored()
    return this.load(settings, this.credentials(settings))
  }

  /**
   * Check the update can be applied — every file read, every key and
   * passphrase tried — and only then store it. Returns the loaded config.
   */
  public save(input: unknown): NetworkConfig {
    const update = NetworkSettingsUpdateSchema.parse(input)
    const settings = this.accepted(update.settings)
    const current = this.credentials(this.stored())
    const passphrases = new Map<string, string>()
    for (const { id } of settings.clientCertificates) {
      const given = this.takesPaths ? update.passphrases?.[id] : undefined
      const value = given === undefined ? current.passphrases.get(id) : given
      if (value !== null && value !== undefined && value !== "") passphrases.set(id, value)
    }
    const givenPassword = update.proxyPassword
    const proxyPassword = givenPassword === undefined ? current.proxyPassword : givenPassword ?? undefined
    const credentials: Credentials = {
      // A password without a username is never sent; don't keep it.
      proxyPassword: settings.proxyUsername && proxyPassword ? proxyPassword : undefined,
      passphrases,
    }
    let config: NetworkConfig
    try {
      config = this.load(settings, credentials)
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : String(error))
    }

    this.settings.set(SETTINGS_KEY, JSON.stringify(settings))
    this.writeSealed(PROXY_PASSWORD_KEY, credentials.proxyPassword)
    for (const id of current.passphrases.keys()) {
      if (!passphrases.has(id)) this.settings.delete(PASSPHRASE_PREFIX + id)
    }
    for (const [id, value] of passphrases) this.writeSealed(PASSPHRASE_PREFIX + id, value)
    return config
  }

  /** The settings to store for what a caller sent, by whether it may name files. */
  private accepted(settings: NetworkSettings): NetworkSettings {
    const named = filesNamed(settings)
    if (this.takesPaths) {
      // A relative path is read from wherever the program was started, which changes.
      if (!named.every((file) => path.isAbsolute(file))) throw new ValidationError("Give the full path of each certificate file.")
      return settings
    }
    if (named.length > 0) throw new ValidationError("This host takes no certificate file path from a browser.")
    // What was set on the computer itself stays as it is.
    const { caCertificateFiles, clientCertificates } = this.stored()
    return { ...settings, caCertificateFiles, clientCertificates }
  }

  /**
   * What requests use. A caller that may name no file cannot repair one either,
   * so for it a certificate that no longer loads is left out and the rest applies.
   */
  private load(settings: NetworkSettings, credentials: Credentials): NetworkConfig {
    const rest = { ...proxyConfig(settings, credentials.proxyPassword), useSystemCa: settings.useSystemCa }
    if (this.takesPaths) return { ...rest, ...certificateConfig(settings, credentials) }
    const left: string[] = []
    const certificates = certificateConfig(settings, credentials, (why) => left.push(why))
    // For whoever runs the host: the caller is told no file.
    if (left.length > 0) log.warn(`stored certificates left out: ${left.join("; ")}`)
    return { ...rest, ...certificates }
  }

  /** Why the stored settings do not load. Only a caller that may name a file is told which one. */
  private problem(settings: NetworkSettings, credentials: Credentials): string | null {
    const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
    try {
      proxyConfig(settings, credentials.proxyPassword)
    } catch (error) {
      return messageOf(error)
    }
    try {
      certificateConfig(settings, credentials)
    } catch (error) {
      return this.takesPaths ? messageOf(error) : STORED_CERTIFICATE_PROBLEM
    }
    return null
  }

  private stored(): NetworkSettings {
    const raw = this.settings.get(SETTINGS_KEY)
    if (raw === undefined) return DEFAULT_NETWORK_SETTINGS
    const parsed = NetworkSettingsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : DEFAULT_NETWORK_SETTINGS
  }

  private credentials(settings: NetworkSettings): Credentials {
    const passphrases = new Map<string, string>()
    for (const { id } of settings.clientCertificates) {
      const value = this.readSealed(PASSPHRASE_PREFIX + id)
      if (value !== undefined) passphrases.set(id, value)
    }
    return { proxyPassword: this.readSealed(PROXY_PASSWORD_KEY), passphrases }
  }

  private writeSealed(key: string, value: string | undefined): void {
    if (value === undefined) {
      this.settings.delete(key)
      return
    }
    const blob = encrypt(value, this.masterKek, "network", undefined, Buffer.from(key))
    this.settings.set(key, JSON.stringify({ nonce: Buffer.from(blob.nonce).toString("base64"), ciphertext: Buffer.from(blob.ciphertext).toString("base64") }))
  }

  private readSealed(key: string): string | undefined {
    const raw = this.settings.get(key)
    if (raw === undefined) return undefined
    const { nonce, ciphertext } = JSON.parse(raw) as { nonce: string; ciphertext: string }
    return decrypt(
      { nonce: Buffer.from(nonce, "base64"), ciphertext: Buffer.from(ciphertext, "base64"), kekId: "network", algorithm: "aes-256-gcm" },
      this.masterKek,
      Buffer.from(key),
    )
  }
}

function filesNamed({ caCertificateFiles, clientCertificates }: NetworkSettings): string[] {
  return [...caCertificateFiles, ...clientCertificates.flatMap(({ certFile, keyFile, pfxFile }) => [certFile, keyFile, pfxFile])].filter((file) => file !== "")
}

/** `leaveOut` hears why a certificate does not load, and it is left out. Without it, that throws. */
function certificateConfig(
  settings: NetworkSettings,
  credentials: Credentials,
  leaveOut?: (why: string) => void,
): Pick<NetworkConfig, "ca" | "clientCertificates"> {
  const loaded = <T>(load: () => T): T[] => {
    try {
      return [load()]
    } catch (error) {
      if (leaveOut === undefined) throw error
      leaveOut(error instanceof Error ? error.message : String(error))
      return []
    }
  }
  return {
    ca: settings.caCertificateFiles.flatMap((file) => loaded(() => loadCaCertificates([file])[0]!)),
    clientCertificates: settings.clientCertificates.flatMap((entry) => {
      const passphrase = credentials.passphrases.get(entry.id)
      return loaded(() =>
        loadClientCertificate({
          host: entry.host,
          ...(entry.pfxFile ? { pfxFile: entry.pfxFile } : {}),
          ...(entry.certFile ? { certFile: entry.certFile } : {}),
          ...(entry.keyFile ? { keyFile: entry.keyFile } : {}),
          ...(passphrase === undefined ? {} : { passphrase }),
        }),
      )
    }),
  }
}

function proxyConfig(settings: NetworkSettings, password: string | undefined): Pick<NetworkConfig, "proxy" | "noProxy"> {
  const text = settings.proxyUrl.trim()
  if (text === "") return {}
  let url: URL
  try {
    url = new URL(text.includes("://") ? text : `http://${text}`)
  } catch {
    throw new Error(`Proxy: ${text} is not a URL`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Proxy: use an http:// or https:// proxy URL")
  if (url.username || url.password) throw new Error("Proxy: put the username and password in their own fields, not in the URL")
  if (settings.proxyUsername) {
    url.username = encodeURIComponent(settings.proxyUsername)
    url.password = encodeURIComponent(password ?? "")
  }
  return { proxy: url.toString(), noProxy: settings.proxyBypass }
}
