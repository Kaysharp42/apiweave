import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentOutputEvent } from "@shared/types/AgentOutputEvent";

/**
 * xterm.js cannot load in jsdom — it measures canvas contexts at import time —
 * so the whole terminal stack is replaced with fakes that record just what the
 * component's contract needs: writes (and their drain callbacks), keystroke
 * listeners, and the bridge calls that carry backpressure.
 */

interface FakeWrite {
  readonly data: string;
  readonly drain?: () => void;
}

const {
  terminalInstances,
  attachOutputMock,
  setPausedMock,
  hasScreenReaderMock,
  resizeMock,
  resizeObservers,
} = vi.hoisted(() => ({
  terminalInstances: [] as {
    cols: number;
    rows: number;
    readonly writes: FakeWrite[];
    readonly disposed: boolean;
    readonly focusCalls: number;
    readonly options: { disableStdin?: boolean; screenReaderMode?: boolean; fontFamily?: string };
    readonly customKeyHandler: ((event: KeyboardEvent) => boolean) | null;
    loadAddon: (addon: unknown) => void;
    onData: (listener: (data: string) => void) => { dispose: () => void };
    attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => { dispose: () => void };
  }[],
  attachOutputMock: vi.fn(),
  setPausedMock: vi.fn(),
  hasScreenReaderMock: vi.fn(),
  resizeMock: vi.fn(),
  resizeObservers: [] as { callback: ResizeObserverCallback }[],
}))

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80
    rows = 24
    writes: FakeWrite[] = []
    disposed = false
    // Counted rather than latched: "focused again" is the whole point of the
    // focus request, and a boolean cannot tell a second call from the first.
    focusCalls = 0
    options: { disableStdin?: boolean; screenReaderMode?: boolean; fontFamily?: string } = {}
    customKeyHandler: ((event: KeyboardEvent) => boolean) | null = null
    constructor(options: { disableStdin?: boolean; fontFamily?: string }) {
      this.options = { ...options }
      terminalInstances.push(this)
    }
    loadAddon = (_addon: unknown): void => undefined
    open = (): void => undefined
    // The drain callback is xterm's own parse-completion signal; the fake
    // keeps it rather than invoking it, because that is the state the
    // backpressure logic exists for: output arrives far faster than it parses.
    write = (data: string, drain?: () => void): void => {
      if (drain === undefined) {
        this.writes.push({ data })
      } else {
        this.writes.push({ data, drain })
      }
    }
    onData = (listener: (data: string) => void): { dispose: () => void } => {
      void listener
      return { dispose: (): void => undefined }
    }
    attachCustomKeyEventHandler = (
      handler: (event: KeyboardEvent) => boolean,
    ): { dispose: () => void } => {
      this.customKeyHandler = handler
      return {
        dispose: (): void => {
          if (this.customKeyHandler === handler) this.customKeyHandler = null
        },
      }
    }
    focus = (): void => {
      this.focusCalls += 1
    }
    dispose = (): void => {
      this.disposed = true
    }
  },
}))

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit = (): void => undefined
  },
}))

vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    onContextLoss = (): void => undefined
    dispose = (): void => undefined
  },
}))

vi.mock("../../../utils/apiweaveClient", () => ({
  agents: {
    setPaused: setPausedMock,
    write: vi.fn().mockResolvedValue(undefined),
    resize: resizeMock,
    attachOutput: attachOutputMock,
  },
  desktop: { hasScreenReader: hasScreenReaderMock },
}))

class FakeResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeObservers.push({ callback })
  }
  observe = (): void => undefined
  unobserve = (): void => undefined
  disconnect = (): void => undefined
}

vi.stubGlobal("ResizeObserver", FakeResizeObserver)

import { AgentTerminal } from "../AgentTerminal";

/** One chunk large enough to trip PAUSE_ABOVE_BYTES with room to spare. */
function hugeChunk(): string {
  return "x".repeat(256 * 1024)
}

function outputEvent(sessionId: string, data: string): AgentOutputEvent {
  return { sessionId, kind: "output", data }
}

beforeEach(() => {
  vi.clearAllMocks()
  terminalInstances.length = 0
  resizeObservers.length = 0
  attachOutputMock.mockImplementation(() => Promise.resolve(() => undefined))
  setPausedMock.mockResolvedValue(undefined)
  hasScreenReaderMock.mockReturnValue(false)
  resizeMock.mockResolvedValue(undefined)
})

describe("AgentTerminal", () => {
  // The screen-reader tree costs ~2.7x the renderer CPU of the terminal itself
  // under a full-screen TUI, so it follows the OS's answer rather than being on
  // for everyone — and it must still be there for the people it is for.
  it.each([
    [false, false],
    [true, true],
  ])("builds the screen-reader tree only when the OS reports one (%s)", async (present, expected) => {
    hasScreenReaderMock.mockReturnValue(present)

    await act(async () => {
      render(<AgentTerminal sessionId="s-a11y" />)
    })

    expect(terminalInstances[0]?.options.screenReaderMode).toBe(expected)
  })

  it("pauses the PTY when unparsed output passes the threshold", async () => {
    const unsubscribe = vi.fn()
    attachOutputMock.mockImplementation(() => Promise.resolve(unsubscribe))
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    const onEvent = attachOutputMock.mock.calls[0]?.[1] as (event: AgentOutputEvent) => void
    onEvent(outputEvent("session-1", hugeChunk()))

    expect(setPausedMock).toHaveBeenCalledWith("session-1", true)
  })

  /**
   * The pause exists to protect the terminal's heap, and a closed terminal has
   * no heap left to protect — but the process behind the PTY is still blocked
   * on its stdout. Unmounting must release the pause, or the session is wedged
   * until the user kills it.
   */
  it("resumes a paused PTY when the terminal unmounts", async () => {
    attachOutputMock.mockImplementation(() => Promise.resolve(() => undefined))
    const { unmount } = render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    const onEvent = attachOutputMock.mock.calls[0]?.[1] as (event: AgentOutputEvent) => void
    onEvent(outputEvent("session-1", hugeChunk()))
    expect(setPausedMock).toHaveBeenLastCalledWith("session-1", true)

    unmount()

    expect(setPausedMock).toHaveBeenCalledTimes(2)
    expect(setPausedMock).toHaveBeenLastCalledWith("session-1", false)
  })

  it("leaves an unpaused PTY alone when the terminal unmounts", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    expect(setPausedMock).not.toHaveBeenCalled()
  })

  it("ignores output for a different session", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    const onEvent = attachOutputMock.mock.calls[0]?.[1] as (event: AgentOutputEvent) => void
    onEvent(outputEvent("session-2", hugeChunk()))

    expect(setPausedMock).not.toHaveBeenCalled()
    expect(terminalInstances[0]?.writes).toHaveLength(0)
  })

  /**
   * A reopened exited session plays its replay, but there is no process behind
   * the PTY any more — keystrokes must stop at xterm instead of travelling to
   * a process that is gone. `disableStdin` is how xterm does that.
   */
  it("swallows stdin for a read-only session without rebuilding the terminal", async () => {
    const { rerender } = render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    expect(terminalInstances[0]?.options.disableStdin).toBe(false)

    rerender(<AgentTerminal sessionId="session-1" readOnly />)
    expect(terminalInstances[0]?.options.disableStdin).toBe(true)
    // The same instance, not a rebuilt one: flipping to read-only must not
    // throw away the scrollback the user is still reading.
    expect(terminalInstances).toHaveLength(1)
  })

  /**
   * The terminal is rebuilt when `sessionId` changes, and xterm's constructor
   * default is `disableStdin: false`. A new terminal for an already-exited
   * session would take keystrokes for a process that is gone until `readOnly`
   * next happened to change value — which, for a session that was read-only from
   * the start, is never.
   */
  it("seeds a rebuilt terminal with the current read-only state", async () => {
    const { rerender } = render(<AgentTerminal sessionId="session-1" readOnly />)
    await act(async () => {})

    rerender(<AgentTerminal sessionId="session-2" readOnly />)
    await act(async () => {})

    expect(terminalInstances).toHaveLength(2)
    expect(terminalInstances[1]?.options.disableStdin).toBe(true)
  })

  /**
   * The agents this hosts are all prompts. Landing outside one means reaching
   * for the mouse before the first keystroke, which is exactly what opening the
   * session was meant to avoid.
   */
  it("takes the keyboard when the session opens", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    expect(terminalInstances[0]?.focusCalls).toBe(1)
  })

  /**
   * Focus is tied to the user's gesture, not to the attach — that resolves at an
   * unpredictable moment afterwards, by which time the user may have moved on to
   * another field and their keystrokes would go to the agent instead. Here the
   * attach never resolves at all, and the terminal is still focused.
   */
  it("does not wait for the attach to focus", async () => {
    attachOutputMock.mockImplementation(() => new Promise(() => undefined))
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    expect(terminalInstances[0]?.focusCalls).toBe(1)
  })

  /**
   * Nothing behind a read-only terminal can be typed at, and the control worth
   * reaching on a finished session is the Resume button below it.
   */
  it("leaves focus alone for a session that has ended", async () => {
    render(<AgentTerminal sessionId="session-1" readOnly />)
    await act(async () => {})

    expect(terminalInstances[0]?.focusCalls).toBe(0)
  })

  /**
   * A session that exits under an open dock is not a focus request: the user is
   * reading the transcript, and pulling the keyboard about because a process
   * ended would be the app talking over them.
   */
  it("does not refocus when a live session becomes read-only", async () => {
    const { rerender } = render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})
    expect(terminalInstances[0]?.focusCalls).toBe(1)

    rerender(<AgentTerminal sessionId="session-1" readOnly />)
    await act(async () => {})

    expect(terminalInstances[0]?.focusCalls).toBe(1)
  })

  /**
   * Clicking a row that is already open changes nothing else about this
   * component — same session, same terminal — so the request is the only thing
   * that can carry "the user asked to type at this agent" through.
   */
  it("takes the keyboard again on a fresh focus request", async () => {
    const { rerender } = render(
      <AgentTerminal sessionId="session-1" focusRequest={1} />,
    )
    await act(async () => {})

    rerender(<AgentTerminal sessionId="session-1" focusRequest={2} />)
    await act(async () => {})

    expect(terminalInstances).toHaveLength(1)
    expect(terminalInstances[0]?.focusCalls).toBe(2)
  })

  it("writes the exit into the terminal and announces it to the owner", async () => {
    const onExit = vi.fn()
    render(<AgentTerminal sessionId="session-1" onExit={onExit} />)
    await act(async () => {})

    const onEvent = attachOutputMock.mock.calls[0]?.[1] as (event: AgentOutputEvent) => void
    onEvent({ sessionId: "session-1", kind: "exit", exitCode: 3 })

    const written = terminalInstances[0]?.writes.map((w) => w.data).join("") ?? ""
    expect(written).toContain("[process exited with code 3]")
    expect(onExit).toHaveBeenCalledWith(3)
  })

  it("reports a session whose output is no longer retained", async () => {
    attachOutputMock.mockImplementation(() => Promise.resolve(null))
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    const written = terminalInstances[0]?.writes.map((w) => w.data).join("") ?? ""
    expect(written).toContain("This session's output is no longer available.")
  })

  /**
   * The keyboard trap escape hatch. xterm would send Tab to the agent's stdin;
   * the custom key handler returns false for an unmodified Tab so the browser
   * keeps it and focus moves with the normal Tab order.
   */
  it("lets Tab leave the terminal instead of sending it to the agent", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    const handler = terminalInstances[0]?.customKeyHandler
    expect(handler).not.toBeNull()

    expect(handler?.({ key: "Tab" } as KeyboardEvent)).toBe(false)
    expect(handler?.({ key: "Tab", shiftKey: true } as KeyboardEvent)).toBe(false)
    expect(handler?.({ key: "Tab", ctrlKey: true } as KeyboardEvent)).toBe(true)
    expect(handler?.({ key: "Enter" } as KeyboardEvent)).toBe(true)
  })

  /**
   * Every resize call crosses IPC and makes the service resolve the session and
   * workspace, so only real geometry changes may be forwarded — but the first
   * size after a terminal is built always is one.
   */
  it("sends the first fitted size once", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    expect(resizeMock).toHaveBeenCalledTimes(1)
    expect(resizeMock).toHaveBeenCalledWith("session-1", 80, 24)
  })

  it("does not resend an unchanged size", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})

    for (let i = 0; i < 3; i += 1) {
      act(() => {
        resizeObservers[0]?.callback([], {} as ResizeObserver)
      })
    }

    expect(resizeMock).toHaveBeenCalledTimes(1)
  })

  it("sends exactly one resize when the geometry changes", async () => {
    render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})
    terminalInstances[0]!.cols = 100

    act(() => {
      resizeObservers[0]?.callback([], {} as ResizeObserver)
      resizeObservers[0]?.callback([], {} as ResizeObserver)
    })
    expect(resizeMock).toHaveBeenCalledTimes(2)
    expect(resizeMock).toHaveBeenLastCalledWith("session-1", 100, 24)

    terminalInstances[0]!.rows = 30
    act(() => {
      resizeObservers[0]?.callback([], {} as ResizeObserver)
    })
    expect(resizeMock).toHaveBeenCalledTimes(3)
    expect(resizeMock).toHaveBeenLastCalledWith("session-1", 100, 30)
  })

  it("sends the size again for a replaced session", async () => {
    const { rerender } = render(<AgentTerminal sessionId="session-1" />)
    await act(async () => {})
    expect(resizeMock).toHaveBeenCalledTimes(1)

    rerender(<AgentTerminal sessionId="session-2" />)
    await act(async () => {})
    expect(resizeMock).toHaveBeenCalledTimes(2)
    expect(resizeMock).toHaveBeenLastCalledWith("session-2", 80, 24)
  })

  it("sends the size again for a remounted terminal", async () => {
    const { rerender } = render(<AgentTerminal key="a" sessionId="session-1" />)
    await act(async () => {})
    expect(resizeMock).toHaveBeenCalledTimes(1)

    rerender(<AgentTerminal key="b" sessionId="session-1" />)
    await act(async () => {})
    expect(resizeMock).toHaveBeenCalledTimes(2)
    expect(resizeMock).toHaveBeenLastCalledWith("session-1", 80, 24)
  })

  describe("web font load", () => {
    let resolveLoad: () => void = () => undefined

    afterEach(() => {
      delete (document as { fonts?: unknown }).fonts
    })

    it("re-fits once when the bundled font finishes loading", async () => {
      Object.defineProperty(document, "fonts", {
        configurable: true,
        value: { load: vi.fn(() => new Promise<unknown[]>((r) => { resolveLoad = () => r([]) })) },
      })
      render(<AgentTerminal sessionId="session-1" />)
      await act(async () => {})
      expect(resizeMock).toHaveBeenCalledTimes(1)
      expect(resizeMock).toHaveBeenCalledWith("session-1", 80, 24)

      terminalInstances[0]!.cols = 100
      await act(async () => {
        resolveLoad()
      })

      expect(resizeMock).toHaveBeenCalledTimes(2)
      expect(resizeMock).toHaveBeenLastCalledWith("session-1", 100, 24)
      expect(terminalInstances[0]!.options.fontFamily).toContain('"JetBrains Mono"')
    })

    it("does not resize when the font is already loaded", async () => {
      Object.defineProperty(document, "fonts", {
        configurable: true,
        value: { load: vi.fn(() => Promise.resolve([])) },
      })
      render(<AgentTerminal sessionId="session-1" />)
      await act(async () => {})

      expect(resizeMock).toHaveBeenCalledTimes(1)
    })

    it("does nothing when the font loads after unmount", async () => {
      Object.defineProperty(document, "fonts", {
        configurable: true,
        value: { load: vi.fn(() => new Promise<unknown[]>((r) => { resolveLoad = () => r([]) })) },
      })
      const { unmount } = render(<AgentTerminal sessionId="session-1" />)
      await act(async () => {})
      unmount()
      terminalInstances[0]!.cols = 100
      await act(async () => {
        resolveLoad()
      })

      expect(resizeMock).toHaveBeenCalledTimes(1)
      expect(terminalInstances[0]!.options.fontFamily).toContain('"JetBrains Mono"')
    })
  })
})
