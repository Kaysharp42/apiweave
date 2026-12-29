import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { z } from "zod"

const SIGN_IN_CODE_TTL_MS = 60_000
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

const stateSchema = z.object({
  port: z.number().int().positive(),
  // Up to 1.7.1 the field was `sessions` and the browser kept a cookie, which other programs may have been sent. Those do not count.
  signedIn: z.array(z.object({ hash: z.string(), expiresAt: z.number() })).default([]),
})
type State = z.infer<typeof stateSchema>

/** Where the port and the sessions are kept between launches. */
export interface WebStateStorage {
  readonly read: () => string | undefined
  readonly write: (state: string) => void
}

const hashOf = (token: string): string => createHash("sha256").update(token).digest("hex")
const newToken = (): string => randomBytes(32).toString("base64url")

/**
 * Which browsers are signed in. Only a session token's hash is stored, so the
 * database never holds anything a browser could sign in with. The hash is also
 * what shows a tab that it talks to the host it signed in to.
 */
export class WebSessionStore {
  private state: State | null
  private readonly codes = new Map<string, number>()
  private temporaryToken: string | null = null

  constructor(
    private readonly storage: WebStateStorage,
    private readonly now: () => number,
    /** No sign-in is written down, and those that were are dropped. */
    private readonly inMemory = false,
  ) {
    this.state = readState(storage)
    if (inMemory && this.state !== null && this.state.signedIn.length > 0) this.save({ ...this.state, signedIn: [] })
  }

  /** The port last listened on. */
  port(): number | null {
    return this.state?.port ?? null
  }

  /**
   * Records the port in use. Once it moves, a program on the old one can read
   * what browsers stored for that address: every session ends.
   */
  setPort(port: number): void {
    if (this.state?.port === port) return
    this.save({ port, signedIn: [] })
  }

  signOutAll(): void {
    this.codes.clear()
    if (this.state !== null) this.save({ ...this.state, signedIn: [] })
  }

  /** Automatic access lasts only while sign-in is off. Never persist it. */
  get automaticSession(): string | null {
    return this.temporaryToken
  }

  setSignInRequired(required: boolean): void {
    this.codes.clear()
    this.temporaryToken = required ? null : newToken()
  }

  /** A single-use code for the link the desktop app opens. */
  createCode(): string {
    const code = newToken()
    this.codes.set(code, this.now() + SIGN_IN_CODE_TTL_MS)
    return code
  }

  /** Trades a code for a session token, or null when it is unknown, used or expired. */
  redeem(code: string): string | null {
    const expiresAt = this.codes.get(code)
    this.codes.delete(code)
    if (this.state === null || expiresAt === undefined || expiresAt <= this.now()) return null
    const token = newToken()
    const live = this.state.signedIn.filter((session) => session.expiresAt > this.now())
    this.save({
      ...this.state,
      signedIn: [...live, { hash: hashOf(token), expiresAt: this.now() + SESSION_TTL_MS }],
    })
    return token
  }

  /**
   * `nonce` signed with the hash of the sign-in that `id` names, which is the hash of that hash: the
   * tab can check it, and nobody who holds neither token nor hash can make it. Null for a sign-in
   * this host does not hold.
   */
  prove(id: string, nonce: string): string | null {
    const held = this.state?.signedIn.filter((session) => session.expiresAt > this.now()).map((session) => session.hash) ?? []
    if (this.temporaryToken !== null) held.push(hashOf(this.temporaryToken))
    const wanted = Buffer.from(id)
    const key = held.find((hash) => {
      const own = Buffer.from(hashOf(hash))
      return own.length === wanted.length && timingSafeEqual(own, wanted)
    })
    return key === undefined ? null : createHmac("sha256", key).update(nonce).digest("hex")
  }

  isSignedIn(token: string | undefined): boolean {
    if (token === undefined || this.state === null) return false
    if (token === this.temporaryToken) return true
    const hash = hashOf(token)
    return this.state.signedIn.some((session) => session.hash === hash && session.expiresAt > this.now())
  }

  private save(state: State): void {
    this.state = state
    this.storage.write(JSON.stringify(this.inMemory ? { ...state, signedIn: [] } : state))
  }
}

/** A record that no longer parses only means every browser signs in again. */
function readState(storage: WebStateStorage): State | null {
  try {
    return stateSchema.parse(JSON.parse(storage.read() ?? "null"))
  } catch {
    return null
  }
}
