import {
  lazy,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import { HashRouter, Routes, Route, Navigate, Outlet } from "react-router";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PaletteProvider } from "./contexts/PaletteContext";
import { WorkspaceProvider } from "./contexts/WorkspaceContext";
import { Toast } from "./components/atoms/Toast";
import { Spinner } from "./components/atoms/Spinner";
import MainLayout from "./components/layout/MainLayout";
import useNavigationStore from "./stores/NavigationStore";
import useWindowChromeStore from "./stores/WindowChromeStore";
import useOnboardingStore from "./stores/OnboardingStore";
import { useAgentRunNotice } from "./hooks/useAgentRunNotice";
import { useRunInputsMissingNotice } from "./hooks/useRunInputsMissingNotice";
import { useAgentDataUpdates } from "./hooks/useAgentDataUpdates";
import { AgentWorkspaceRepositoryPrompt } from "./components/organisms/AgentWorkspaceRepositoryPrompt";
import { MissingRunInputsDialog } from "./components/organisms/MissingRunInputsDialog";
import { useWindowTitle } from "./hooks/useWindowTitle";
import { useWebAddressNotice } from "./hooks/useWebAddressNotice";
import { apiweave, desktop } from "./utils/apiweaveClient";
import { getLastWorkspaceSlug } from "./utils/workspacePreference";
import type { Workspace } from "./types/Workspace";
import useCanvasSurfaceStore from "./stores/CanvasSurfaceStore";
import useCanvasSettingsStore from "./stores/CanvasSettingsStore";
import { AppContext } from "./contexts/AppContext";
import type { WorkspacePageRouteProps } from "./types/WorkspacePageRouteProps";
import { useThemePreference } from "./hooks/useThemePreference";
import { interfaceThemeFor } from "./constants/interfaceThemes";
import { getStoredValue, setStoredValue } from "./utils/storedValue";
import { lazyNamed } from "./utils/lazyNamed";
import { PageRouteFrame } from "./components/layout/PageRouteFrame";
import { offers } from "./utils/offers";

// The settings and tutorial screens are their own chunks: the canvas is the
// app's steady state, and a session that never opens Settings should not parse
// the agents, MCP, network and update panels (or the tutorial curriculum) on
// the way in. One lazy boundary per route keeps the shell and the canvas out of
// the reload.
const WorkspaceSecretsPage = lazyNamed(
  () => import("./pages/WorkspaceSecretsPage"),
  "WorkspaceSecretsPage",
);
const BranchReviewPage = lazyNamed(
  () => import("./pages/BranchReviewPage"),
  "BranchReviewPage",
);
const WorkspaceVersionHistoryPage = lazyNamed(
  () => import("./pages/WorkspaceVersionHistoryPage"),
  "WorkspaceVersionHistoryPage",
);
const WorkspaceEnvironmentsPage = lazy(() =>
  import("./pages/WorkspaceEnvironmentsPage"),
);
const WorkspaceProjectPage = lazyNamed(
  () => import("./pages/WorkspaceProjectPage"),
  "WorkspaceProjectPage",
);
const AppSettingsPage = lazyNamed(
  () => import("./pages/AppSettingsPage"),
  "AppSettingsPage",
);
const WhatsNewPage = lazyNamed(
  () => import("./pages/WhatsNewPage"),
  "WhatsNewPage",
);
const TutorialPage = lazy(() => import("./pages/TutorialPage"));
const HomePage = lazyNamed(() => import("./pages/HomePage"), "HomePage");

// Reopen the workspace the user last had selected, as long as it still
// exists. Falls back to the personal workspace (then the first available)
// when there is no remembered slug or it has been removed.
function pickDefaultWorkspace(
  workspaces: readonly Workspace[],
  lastSlug: string | null,
): Workspace | undefined {
  const lastMatch = lastSlug
    ? workspaces.find((entry) => entry.slug === lastSlug)
    : undefined;
  return (
    lastMatch ?? workspaces.find((entry) => entry.isPersonal) ?? workspaces[0]
  );
}

/**
 * Where a bare `/app` visit should land: the remembered workspace, or a freshly
 * created personal one. `null` means the attempt was abandoned because the
 * component unmounted before it could create anything.
 */
async function resolveDefaultWorkspacePath(
  isCancelled: () => boolean,
): Promise<string | null> {
  const workspaces = await apiweave.workspaces.list();
  if (isCancelled()) return null;

  const workspace = pickDefaultWorkspace(workspaces, getLastWorkspaceSlug());
  if (!workspace) {
    await apiweave.workspaces.create({
      name: "Personal",
      slug: "personal",
      isPersonal: true,
    });
    return "/personal/home";
  }

  return `/${workspace.slug}/home`;
}

function DefaultWorkspaceRedirect() {
  const [targetPath, setTargetPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    resolveDefaultWorkspacePath(() => cancelled).then(
      (path) => {
        if (!cancelled && path !== null) setTargetPath(path);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load workspaces. Please restart the app.",
        );
      },
    );

    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-(--aw-surface) p-6">
        <div className="max-w-md text-center">
          <h1 className="text-title font-semibold text-text-primary">
            Failed to load workspace
          </h1>
          <p className="mt-2 text-body text-text-secondary">
            {error}
          </p>
        </div>
      </div>
    );
  }

  if (targetPath) {
    return <Navigate to={targetPath} replace />;
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-(--aw-surface)">
      <Spinner size="lg" />
    </div>
  );
}

/**
 * The workspace list for every app route, mounted once above the
 * router's outlet instead of once per route element.
 *
 * A pathless layout route, deliberately. When each route built its own
 * `ProtectedRoute` → `WorkspaceProvider` → shell tree, a hop between two of
 * them handed React a different component type in the same position, so it tore
 * the subtree down and built a new one: the workspace list was refetched, the
 * canvas and its ReactFlow instance were recreated, and the window sat blank for
 * ~150ms every trip in or out of Settings. Sharing one parent element keeps
 * these instances mounted across those navigations and swaps only what
 * `<Outlet />` renders.
 */
function WorkspaceRoutes() {
  return (
    <WorkspaceProvider>
      <Outlet />
    </WorkspaceProvider>
  );
}

/**
 * The app chrome — header, nav rail, sidebar, agent pane, footer — for the
 * routes that show it, nested inside `WorkspaceRoutes` so the providers above it
 * persist too. See the note there for why this is a layout route rather than a
 * wrapper each route renders for itself.
 */
function AppShellRoutes() {
  // Mounted here, above the outlet, for the same reason the providers are: a run
  // an agent starts on a workflow that is not open has to be announced whatever
  // route the user is on, and a per-route listener would miss the ones that land
  // while they are in Settings.
  useAgentRunNotice();
  // An agent's run refused for unset values: only the user can add a secret,
  // so they are shown what is missing wherever they are.
  useRunInputsMissingNotice();
  // Same reasoning, for everything an agent writes that is not a run: the
  // sidebar, environments and presets have to refetch wherever the user is.
  useAgentDataUpdates();
  // The window's title names the tab being edited, wherever the user is.
  useWindowTitle();
  useWebAddressNotice();

  return (
    <div className="relative flex h-screen flex-col bg-surface font-sans text-text-primary">
      <MainLayout>
        <Outlet />
      </MainLayout>
      {/* A workspace an agent creates is offered a repository wherever the user is. */}
      <AgentWorkspaceRepositoryPrompt />
      {/* What a refused run was missing — the canvas's own Run, or an agent's. */}
      <MissingRunInputsDialog />
    </div>
  );
}

/**
 * What a workflows path renders: nothing.
 *
 * The canvas is not a route element — `MainLayout` keeps one mounted for the
 * whole session, so a route that produced it would unmount it on the way to
 * Settings and rebuild it on the way back. Explicitly nothing rather than an
 * elementless `<Route>`, which React Router warns about as a likely mistake.
 */
const CanvasRoute = () => null;

/**
 * A page that sits over the canvas: the settings pages and a project's page.
 *
 * It owns the two things a page has to say for itself now that the shell
 * outlives the route:
 *
 * - **Its nav section.** The shell was rebuilt on every navigation before, so
 *   claiming the section once per shell mount was enough. `MainLayout` still
 *   owns the way back out — it drops "settings" as soon as the path stops being
 *   a settings route.
 * - **That the canvas is covered.** `MainLayout` keeps one canvas mounted for
 *   the whole session; this is what tells it to stand down. `useLayoutEffect`
 *   rather than `useEffect` so the canvas is hidden in the same commit that
 *   paints this surface, with no frame showing both.
 *
 * The surface is absolute and opaque so the canvas keeps its own box underneath
 * and never sees a resize — see the note on `content` in `MainLayout` and on
 * `PageRouteFrame`, which also mounts the ASCII field for page routes only.
 */
function WorkspacePageRoute({
  children,
  navState = "settings",
}: WorkspacePageRouteProps) {
  const setNavState = useNavigationStore((state) => state.setNavState);
  const setCovered = useCanvasSurfaceStore((state) => state.setCovered);

  useEffect(() => {
    setNavState(navState);
  }, [setNavState, navState]);

  useLayoutEffect(() => {
    setCovered(true);
    return () => setCovered(false);
  }, [setCovered]);

  return (
    <PageRouteFrame>{children}</PageRouteFrame>
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

function App() {
  const { darkMode, theme, themePreference, setThemePreference } =
    useThemePreference();

  const [autoSaveEnabled, setAutoSaveEnabled] = useState(() => {
    try {
      const stored = getStoredValue("autoSaveEnabled");
      if (stored !== null) return stored === "true";
      return true;
    } catch {
      return true;
    }
  });

  // Read once: the wand needs the default layout before Settings is ever opened.
  useEffect(() => {
    void useCanvasSettingsStore.getState().load();
  }, []);

  // The theme is painted before first paint by the inline script in
  // `index.html`; this keeps it current after a switch (and after the OS
  // flips under `system`). `.dark` stays on for every theme except light, and
  // `data-interface-theme` names the five themes layered over the dark block.
  useEffect(() => {
    try {
      const root = document.documentElement;
      root.classList.toggle("dark", darkMode);
      root.setAttribute("data-theme", darkMode ? "apiweave-dark" : "apiweave");
      const interfaceTheme = interfaceThemeFor(theme);
      if (interfaceTheme === null) {
        root.removeAttribute("data-interface-theme");
      } else {
        root.setAttribute("data-interface-theme", interfaceTheme);
      }
    } catch {
      // ignore
    }
  }, [darkMode, theme]);

  // The window background and native window-control overlay are painted by
  // main, which cannot read the theme preference or see a dialog's backdrop;
  // tell it, so a theme flip repaints them with the page rather than at the
  // next launch, and a dialog dims the controls with everything else. `theme`
  // is resolved, so this also fires when the OS setting flips under `system`.
  // The preference is what main remembers for the next window: it fires on its
  // own too, because switching between `system` and the theme the OS already
  // resolves to changes what the next launch must do without changing `theme`.
  const windowDimmed = useWindowChromeStore((s) => s.backdrops > 0);
  useEffect(() => {
    void desktop
      .applyChrome({ theme, dimmed: windowDimmed, preference: themePreference })
      .catch(() => undefined);
  }, [theme, windowDimmed, themePreference]);

  // Traffic lights sit over the top-left of the window on macOS; the stylesheet
  // keeps the shell's chrome clear of them. Set once — the platform cannot change while
  // the window is open.
  useEffect(() => {
    const platform = desktop.platform();
    if (platform !== null) {
      document.documentElement.dataset.platform = platform;
    }
  }, []);

  useEffect(() => {
    void useOnboardingStore.getState().load();
  }, []);

  useEffect(() => {
    try {
      setStoredValue("autoSaveEnabled", autoSaveEnabled ? "true" : "false");
    } catch {
      // ignore
    }
  }, [autoSaveEnabled]);

  const appContextValue = useMemo(
    () => ({
      darkMode,
      themePreference,
      setThemePreference,
      autoSaveEnabled,
      setAutoSaveEnabled,
    }),
    [darkMode, themePreference, setThemePreference, autoSaveEnabled],
  );

  return (
    <AppContext.Provider value={appContextValue}>
      <PaletteProvider>
        {/* Commit the empty-canvas redirect before a sidebar action can race it. */}
        <HashRouter useTransitions={false}>
          <Routes>
            <Route path="/" element={<Navigate to="/app" replace />} />

            {/* Every app route shares one workspace parent, so
                moving between them never remounts the providers. */}
            <Route element={<WorkspaceRoutes />}>
              <Route path="/app" element={<DefaultWorkspaceRedirect />} />

              {/* Slug-based workspace routes. Redirects only, kept outside
                  the shell so they never paint an empty one on the way
                  through. */}
              <Route
                path="/:orgSlug/personal"
                element={<Navigate to="home" replace />}
              />
              <Route
                path="/:orgSlug/:workspaceSlug"
                element={<Navigate to="home" replace />}
              />

              {/* Everything that shows the app chrome. One shell element for
                  all of them is what keeps a hop between the canvas and
                  Settings from rebuilding the app. */}
              <Route element={<AppShellRoutes />}>
                {/* These match the shell and put nothing over the canvas
                    it already holds — see `CanvasRoute`. */}
                <Route
                  path="/:workspaceSlug/workflows"
                  element={<CanvasRoute />}
                />
                <Route
                  path="/:workspaceSlug/workflows/:workflowId"
                  element={<CanvasRoute />}
                />
                {/* Home, where a workspace opens: its recent runs. */}
                <Route
                  path="/:workspaceSlug/home"
                  element={
                    <WorkspacePageRoute navState="home">
                      <HomePage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/home"
                  element={
                    <WorkspacePageRoute navState="home">
                      <HomePage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:workspaceSlug/tutorials"
                  element={
                    <WorkspacePageRoute navState="workflows">
                      <TutorialPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:workspaceSlug/tutorials/:lessonId"
                  element={
                    <WorkspacePageRoute navState="workflows">
                      <TutorialPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/workflows"
                  element={<CanvasRoute />}
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/tutorials"
                  element={
                    <WorkspacePageRoute navState="workflows">
                      <TutorialPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/tutorials/:lessonId"
                  element={
                    <WorkspacePageRoute navState="workflows">
                      <TutorialPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/workflows/:workflowId"
                  element={<CanvasRoute />}
                />

                <Route
                  path="/:orgSlug/:workspaceSlug/review"
                  element={
                    <WorkspacePageRoute navState="workflows">
                      <BranchReviewPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/settings/environments"
                  element={
                    <WorkspacePageRoute>
                      <WorkspaceEnvironmentsPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/settings/secrets"
                  element={
                    <WorkspacePageRoute>
                      <WorkspaceSecretsPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/settings/version-history"
                  element={
                    <WorkspacePageRoute>
                      <WorkspaceVersionHistoryPage />
                    </WorkspacePageRoute>
                  }
                />
                {/* The app-scoped settings — one page each, matched after the
                    static workspace-scoped paths above. */}
                <Route
                  path="/:orgSlug/:workspaceSlug/settings/updates/whats-new"
                  element={
                    offers("updates") ? (
                      <WorkspacePageRoute>
                        <WhatsNewPage />
                      </WorkspacePageRoute>
                    ) : (
                      // Its parent page is hidden too, and goes where hidden settings pages go.
                      <Navigate to=".." relative="path" replace />
                    )
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/settings/:section"
                  element={
                    <WorkspacePageRoute>
                      <AppSettingsPage />
                    </WorkspacePageRoute>
                  }
                />
                <Route
                  path="/:orgSlug/:workspaceSlug/projects/:projectId"
                  element={
                    <WorkspacePageRoute navState="projects">
                      <WorkspaceProjectPage />
                    </WorkspacePageRoute>
                  }
                />
              </Route>

              <Route path="/*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </HashRouter>
        <Toast />
      </PaletteProvider>
    </AppContext.Provider>
  );
}

export default App;
