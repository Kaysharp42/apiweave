import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { AppContext } from "../../contexts/AppContext";
import useCanvasPrefsStore from "../../stores/CanvasPrefsStore";
import useCanvasSurfaceStore from "../../stores/CanvasSurfaceStore";
import { ToastOffsets } from "../../constants/CanvasChrome";
import { Toast } from "./Toast";

const captured = vi.hoisted(() => ({
  props: null as Record<string, unknown> | null,
}));

vi.mock("sonner", () => ({
  Toaster: (props: Record<string, unknown>) => {
    captured.props = props;
    return null;
  },
}));

beforeEach(() => {
  useCanvasSurfaceStore.setState({ isCovered: false });
  useCanvasPrefsStore.setState({ minimapVisible: false });
});

describe("Toast", () => {
  it("stacks bottom-right, clear of the status bar, the run-follow pill and the action stack", () => {
    render(<Toast />);

    expect(captured.props?.position).toBe("bottom-right");
    expect(captured.props?.offset).toEqual({ bottom: ToastOffsets.bottom, right: 56 });
  });

  it("moves out past the minimap only while the canvas shows it", () => {
    useCanvasPrefsStore.setState({ minimapVisible: true });
    render(<Toast />);

    expect(captured.props?.offset).toEqual({ bottom: ToastOffsets.bottom, right: 180 });
  });

  it("ignores the minimap preference while a page route covers the canvas", () => {
    useCanvasPrefsStore.setState({ minimapVisible: true });
    useCanvasSurfaceStore.setState({ isCovered: true });
    render(<Toast />);

    expect(captured.props?.offset).toEqual({ bottom: ToastOffsets.bottom, right: 56 });
  });

  it("narrows the stack so it clears the canvas zoom controls", () => {
    render(<Toast />);

    expect(captured.props?.style).toMatchObject({ "--width": "300px" });
  });

  it("floats: opaque float surface, no border, at most four at once", () => {
    render(<Toast />);

    expect(captured.props?.style).toMatchObject({
      "--normal-bg": "var(--aw-surface-float)",
      "--normal-border": "transparent",
    });
    expect(captured.props?.visibleToasts).toBe(4);
  });

  it("follows the app theme rather than the OS theme", () => {
    render(
      <AppContext.Provider
        value={{
          darkMode: true,
          themePreference: "dark",
          setThemePreference: () => {},
          autoSaveEnabled: true,
          setAutoSaveEnabled: () => {},
        }}
      >
        <Toast />
      </AppContext.Provider>,
    );

    expect(captured.props?.theme).toBe("dark");
  });
});
