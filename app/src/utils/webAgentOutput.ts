import type { AgentOutputEvent } from "@shared/types/AgentOutputEvent";
import {
  AGENT_OUTPUT_CHANNEL,
  AGENT_STREAM_CHANNELS,
} from "../../core/ipc/channels";
import { call, subscribe } from "./webConnection";

interface OutputStream {
  streamId: string;
  readonly sessionId: string;
  readonly onEvent: (event: AgentOutputEvent) => void;
}

/** xterm's full reset: the replay that follows a reconnect draws the terminal again from the start. */
const RESET = "\u001bc";

const streams = new Set<OutputStream>();
let lastStream = 0;

subscribe<{ readonly streamId: string; readonly event: AgentOutputEvent }>(
  AGENT_OUTPUT_CHANNEL,
  ({ streamId, event }) => {
    for (const stream of streams) {
      if (stream.streamId === streamId) stream.onEvent(event);
    }
  },
);

const attach = (stream: OutputStream): Promise<boolean> =>
  call<boolean>(
    AGENT_STREAM_CHANNELS.attach,
    stream.sessionId,
    stream.streamId,
  );

/** A terminal's output, over the tab's socket. Null when the session has none to show. */
export async function attachWebOutput(
  sessionId: string,
  onEvent: (event: AgentOutputEvent) => void,
): Promise<(() => void) | null> {
  const stream: OutputStream = {
    streamId: String(++lastStream),
    sessionId,
    onEvent,
  };
  streams.add(stream);
  const attached = await attach(stream).catch((error: unknown) => {
    streams.delete(stream);
    throw error;
  });
  if (!attached) {
    streams.delete(stream);
    return null;
  }
  return () => {
    streams.delete(stream);
    void call(AGENT_STREAM_CHANNELS.detach, stream.streamId).catch(
      () => undefined,
    );
  };
}

/** The connection came back: main closed every stream when it went. */
export function reattachWebOutput(): void {
  for (const stream of streams) {
    const { sessionId, onEvent } = stream;
    stream.streamId = String(++lastStream);
    onEvent({ kind: "output", sessionId, data: RESET });
    void attach(stream).then(
      (attached) => {
        if (attached) return;
        streams.delete(stream);
        onEvent({
          kind: "output",
          sessionId,
          data: "\u001b[2mThis session's output is no longer available.\u001b[0m\r\n",
        });
      },
      // Lost again: the next reconnect tries once more.
      () => undefined,
    );
  }
}
