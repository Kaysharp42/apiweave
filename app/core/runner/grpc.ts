import { createSecureContext } from "node:tls"
import * as grpc from "@grpc/grpc-js"
import type { TlsClientOptions } from "./network"
import { schemaFromReflection } from "./grpc_reflection"
import { GrpcSchemaError, schemaFromProtoFiles, unaryMethod, type GrpcSchema } from "./grpc_schema"

// By default grpc-js prints metadata it refuses, as the server wrote it. Whoever sets its verbosity asks for its log.
if (process.env["GRPC_NODE_VERBOSITY"] === undefined && process.env["GRPC_VERBOSITY"] === undefined) {
  grpc.setLogVerbosity(grpc.logVerbosity.NONE)
}

/** Where a call goes and how its channel is secured. */
export interface GrpcConnection {
  /** `host:port`. */
  readonly target: string
  readonly tls: boolean
  readonly sslVerify: boolean
  /** The network settings' CAs and client certificate for `https://<target>`; see `SafeHttp.tlsOptionsFor`. */
  readonly tlsOptionsFor: (url: string, rejectUnauthorized: boolean) => TlsClientOptions
  /** The configured proxy for `host:port`, or undefined to connect directly; see `SafeHttp.proxyFor`. */
  readonly proxyFor: (target: string) => string | undefined
}

/** Where the service definition comes from. */
export type GrpcSchemaSource =
  | { readonly kind: "reflection" }
  | { readonly kind: "proto"; readonly files: Readonly<Record<string, string>> }

export interface GrpcUnaryRequest {
  readonly connection: GrpcConnection
  readonly schema: GrpcSchema
  readonly service: string
  readonly method: string
  readonly message: unknown
  /** Lowercase keys; keys ending in `-bin` are sent as binary from base64. */
  readonly metadata: Readonly<Record<string, string>>
  readonly deadlineMs: number
  readonly signal?: AbortSignal | undefined
}

export interface GrpcUnaryResponse {
  readonly code: number
  readonly codeName: string
  readonly statusMessage: string
  /** The decoded message; undefined when the call did not succeed. */
  readonly body: unknown
  readonly headers: Record<string, string>
  readonly trailers: Record<string, string>
}

const MAX_METADATA_ENTRIES = 100

export function createClient(connection: GrpcConnection): grpc.Client {
  // grpc-js also takes `unix:/path`, a socket of a program on this computer. The target is host:port.
  if (/^unix:/i.test(connection.target)) throw new GrpcSchemaError("The gRPC target must be a host and port, not a socket file")
  const options: grpc.ChannelOptions = {
    // Retries would send a non-idempotent call twice behind the test's back.
    "grpc.enable_retries": 0,
    // The proxy comes from the network settings (and, in the CLI, from
    // --proxy / HTTPS_PROXY, which become those settings), never from grpc-js
    // reading the process environment behind the app's back.
    "grpc.enable_http_proxy": 0,
  }
  const proxy = connection.proxyFor(connection.target)
  if (proxy === undefined) return new grpc.Client(connection.target, channelCredentials(connection), options)
  const url = new URL(proxy)
  if (url.protocol !== "http:") {
    throw new Error(`gRPC can only go through an http:// proxy, not ${url.protocol}//`)
  }
  // grpc-js builds the same CONNECT tunnel here that its own environment
  // mapping would, per channel: the client connects to the proxy, the tunnel
  // names the real `target` (which is also the host TLS verifies, so TLS stays
  // end to end), and the CONNECT carries the URL's credentials.
  const credentials = url.username === ""
    ? {}
    : { "grpc.http_connect_creds": `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` }
  return new grpc.Client(`${url.hostname}:${url.port === "" ? "80" : url.port}`, channelCredentials(connection), {
    ...options,
    "grpc.http_connect_target": `dns:${connection.target}`,
    ...credentials,
  })
}

function channelCredentials(connection: GrpcConnection): grpc.ChannelCredentials {
  if (!connection.tls) return grpc.credentials.createInsecure()
  // `tlsOptionsFor` already combined the node's toggle with the network config's.
  const { ca, cert, key, pfx, passphrase, rejectUnauthorized } = connection.tlsOptionsFor(`https://${connection.target}`, connection.sslVerify)
  const context = createSecureContext({
    ...(ca === undefined ? {} : { ca }),
    ...(cert === undefined ? {} : { cert }),
    ...(key === undefined ? {} : { key }),
    ...(pfx === undefined ? {} : { pfx }),
    ...(passphrase === undefined ? {} : { passphrase }),
  })
  return grpc.credentials.createFromSecureContext(context, { rejectUnauthorized })
}

/** The schema a node's source describes: parsed in memory for `proto`, fetched from the server for `reflection`. */
export async function loadGrpcSchema(connection: GrpcConnection, source: GrpcSchemaSource): Promise<GrpcSchema> {
  if (source.kind === "proto") return schemaFromProtoFiles(source.files)
  const client = createClient(connection)
  try {
    return await schemaFromReflection(client)
  } finally {
    client.close()
  }
}

export function toMetadata(entries: Readonly<Record<string, string>>): grpc.Metadata {
  const metadata = new grpc.Metadata()
  for (const [key, value] of Object.entries(entries)) {
    try {
      if (key.endsWith("-bin")) metadata.add(key, Buffer.from(value, "base64"))
      else metadata.add(key, value)
    } catch (error) {
      throw new GrpcSchemaError(`Invalid metadata "${key}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return metadata
}

export function fromMetadata(metadata: grpc.Metadata | undefined): Record<string, string> {
  const record: Record<string, string> = {}
  if (metadata === undefined) return record
  for (const [key, values] of Object.entries(metadata.toJSON()).slice(0, MAX_METADATA_ENTRIES)) {
    record[key] = values.map((value) => (typeof value === "string" ? value : value.toString("base64"))).join(", ")
  }
  return record
}

/** Makes one unary call. Resolves with whatever status the server answered with — a non-OK status is a result, not a throw. */
export async function callUnary(request: GrpcUnaryRequest): Promise<GrpcUnaryResponse> {
  const definition = unaryMethod(request.schema, request.service, request.method)
  const metadata = toMetadata(request.metadata)
  try {
    // A message that does not fit the request type is the author's mistake: report it before connecting.
    definition.requestSerialize(request.message as object)
  } catch (error) {
    throw new GrpcSchemaError(`The message does not match ${request.method}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const client = createClient(request.connection)
  try {
    return await new Promise<GrpcUnaryResponse>((resolve) => {
      let headers: grpc.Metadata | undefined
      let body: unknown
      const call = client.makeUnaryRequest(
        definition.path,
        definition.requestSerialize,
        definition.responseDeserialize,
        request.message as object,
        metadata,
        { deadline: Date.now() + request.deadlineMs },
        (_error, value) => {
          body = value
        },
      )
      call.on("metadata", (received) => {
        headers = received
      })
      call.on("status", (status) => {
        // Callback and status fire back to back; deliver after the callback has stored the message.
        setImmediate(() =>
          resolve({
            code: status.code,
            codeName: grpc.status[status.code] ?? String(status.code),
            statusMessage: status.details,
            body: status.code === grpc.status.OK ? body : undefined,
            headers: fromMetadata(headers),
            trailers: fromMetadata(status.metadata),
          }),
        )
      })
      const onAbort = (): void => call.cancel()
      if (request.signal?.aborted) onAbort()
      request.signal?.addEventListener("abort", onAbort, { once: true })
      call.on("status", () => request.signal?.removeEventListener("abort", onAbort))
    })
  } finally {
    client.close()
  }
}
