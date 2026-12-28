import type { TutorialChapter } from "../../types";
import { offers } from "../../utils/offers";

/**
 * Chapter 9 — App. Settings, and updates/startup.
 */
export const appChapter: TutorialChapter = {
  id: "app",
  title: "App",
  summary:
    "Preferences, appearance, background operation and keeping the app up to date.",
  lessons: [
    {
      id: "settings",
      chapterId: "app",
      title: "Settings and preferences",
      summary:
        "The theme, canvas interaction and tips, and the split between workspace-scoped and app-scoped settings.",
      outcome:
        "You can find every preference and know which ones are per-machine and which are per-workspace.",
      keywords: [
        "settings",
        "preferences",
        "theme",
        "appearance",
        "canvas",
        "tips",
        "drag",
        "snap",
        "zoom",
        "workspace settings",
      ],
      durationMinutes: 5,
      prerequisites: ["The app is open."],
      steps: [
        {
          title: "Find the two settings groups",
          instruction:
            `Open Settings from the sidebar's navigation rows. The sidebar then lists Workspace (Projects, Environments, Secrets, Version history (git)) and App (${offers("agents") ? "Agents, Appearance, Background, Browser, Canvas, Git accounts, MCP server, Network, Updates, About" : "Getting started, Appearance, Browser, Canvas, Network, Storage, About"}).`,
          detail:
            "Workspace settings are scoped to the workspace you are in; app settings are per-machine. In the collapsed sidebar, Settings is an icon-only row with a tooltip.",
        },
        {
          title: "Choose a theme",
          instruction:
            "Open Settings → Appearance and pick one of the eight theme tiles, or use the theme button in the sidebar footer for a quick switch.",
          detail:
            "Each tile paints the theme it offers. Follow system switches with your OS light or dark setting and shows which one it resolved to; a named theme stays put.",
        },
        {
          title: "Choose the left-drag behaviour",
          instruction:
            "Open Settings → Canvas and set Left-drag on empty canvas to Pan the canvas or Box-select nodes.",
          detail:
            "Holding Space always pans, whichever mode is chosen, and middle-drag pans either way.",
        },
        {
          title: "Tune zoom and snapping",
          instruction:
            "Toggle Wheel zooms. Turn on Snap to grid and set Grid size in pixels; 24 matches the dots you can see.",
        },
        {
          title: "Control contextual tips",
          instruction:
            "Toggle Contextual canvas tips to show or hide the shortcut hints that appear when a selection unlocks an action.",
        },
        {
          title: "Use the workspace-scoped settings",
          instruction:
            "Use Settings → Environments and Settings → Secrets for the resources scoped to the current workspace, and the Projects row to switch the sidebar to the projects list.",
        },
        ...(offers("agents")
          ? [
              {
                title: "Reach the app-scoped panels",
                instruction:
                  "Open Settings → Agents, MCP server and Updates for the per-machine configuration covered in their own lessons.",
              },
            ]
          : []),
      ],
      example: {
        caption: "What lives where",
        language: "text",
        code: offers("agents")
          ? "Workspace                   App (per machine)\n  Projects                    Agents\n  Environments                Appearance\n  Secrets                     Background\n  Version history (git)       Browser\n                              Canvas\n                              Git accounts\n                              MCP server\n                              Network\n                              Updates\n                              About"
          : "Workspace                   App (per machine)\n  Projects                    Getting started\n  Environments                Appearance\n  Secrets                     Browser\n  Version history (git)       Canvas\n                              Network\n                              Storage\n                              About",
      },
      expectedResult:
        "Canvas interaction feels the way you configured it, and you can tell a per-machine preference from a per-workspace resource at a glance.",
      troubleshooting: [
        {
          title: "A preference did not stick",
          instruction:
            "Canvas preferences persist locally. Reopen Settings to confirm the current value.",
        },
        {
          title: "You cannot find an environment you expected",
          instruction:
            "Environments are workspace-scoped. Switch to the workspace that owns it.",
        },
      ],
      relatedLessonIds: ["canvas", "environments", "git-track", "updates"],
      destination: { label: "Open Canvas settings", path: "canvas-settings" },
    },
    {
      id: "updates",
      chapterId: "app",
      title: "Updates and startup",
      summary:
        "Notify, Automatic and Manual policies; check/download/install controls; the update banner; and what a failed startup looks like.",
      outcome:
        "You control when the app checks for and installs new versions, and you can diagnose a startup that does not finish.",
      keywords: [
        "update",
        "updates",
        "version",
        "release",
        "policy",
        "notify",
        "automatic",
        "manual",
        "install",
        "startup",
        "boot",
      ],
      durationMinutes: 5,
      prerequisites: ["The app is running."],
      steps: [
        {
          title: "Open the update settings",
          instruction:
            "Open Settings → Updates. The panel shows your current version and the last time a check ran.",
        },
        {
          title: "Pick a policy",
          instruction:
            "Choose Notify me, Automatic, or Manual only.",
          detail:
            "Notify me checks on launch and periodically and downloads only when you ask. Automatic downloads in the background and installs on quit. Manual only never checks on its own; the Check for updates button is the only thing that reaches the network.",
        },
        {
          title: "Know the platform limits",
          instruction:
            "Know that Windows and Linux AppImage builds can download and stage an update themselves, while macOS and the .deb/.rpm/.pacman packages only ever show a new-version notice with a link to the release page.",
          detail:
            "On those platforms Automatic is not offered, because the app cannot install the update itself.",
        },
        {
          title: "Check and install",
          instruction:
            "Click Check for updates to run a check on demand. When a release is found, use the download and install controls; a downloaded update raises a banner with Restart now and Later.",
        },
        {
          title: "Notice the update indicator",
          instruction:
            "Watch for a dot on the Settings row in the sidebar, and on the Updates row inside it, when a release is available or a downloaded update is waiting.",
        },
        {
          title: "Read the update log",
          instruction:
            "If a check or download misbehaves, use Settings → Updates → Show update log to reveal today's log file (apiweave-main-YYYY-MM-DD.log) in your file manager. It records every check, download and error.",
        },
        {
          title: "Recover from a failed startup",
          instruction:
            "If startup fails, for example because the database was written by a newer APIWeave build, the app shows an APIWeave could not start dialog that names the error, the log file and the data folder, then exits. Fix the cause it names, then relaunch the app.",
          detail:
            "The app opens the local database and secrets keyfile before any window appears, so a startup failure never leaves a blank window behind.",
        },
      ],
      example: {
        caption: "What each policy reaches the network for",
        language: "text",
        code: "Notify me (default)  check on launch + periodically; download only when asked\nAutomatic            check + download in background; install on quit (self-install platforms)\nManual only          never checks on its own; only Check for updates does",
      },
      expectedResult:
        "The app checks for updates on the schedule you chose, self-installs where the platform supports it, and reports a failed check quietly unless you asked for it.",
      troubleshooting: [
        {
          title: "Automatic is not offered",
          instruction:
            "This platform cannot self-install (macOS, or a .deb/.rpm/.pacman package). Use Notify me and install from the release page.",
        },
        {
          title: "A background check reported nothing",
          instruction:
            "Self-initiated checks stay quiet unless they find something; a check that failed because the machine was briefly offline is written to the log rather than shown.",
        },
        {
          title: "APIWeave could not start",
          instruction:
            "Startup failed before a window opened. Read the error in the dialog, check the log file it names and the data folder's disk permissions, then relaunch.",
        },
      ],
      relatedLessonIds: ["settings"],
      destination: { label: "Open Updates", path: "updates" },
    },
    {
      id: "appearance",
      chapterId: "app",
      title: "Pick a theme",
      summary:
        "The eight themes, the gallery on Settings › Appearance, the sidebar footer's theme menu, what Follow system does, and why status colours mean the same thing in every theme.",
      outcome:
        "You can choose the theme you want from either surface, understand which ones follow the operating system, and read the canvas the same way in all eight.",
      keywords: [
        "theme",
        "appearance",
        "dark",
        "light",
        "oled",
        "mono",
        "catppuccin",
        "follow system",
        "system theme",
        "gallery",
        "status colours",
      ],
      durationMinutes: 4,
      prerequisites: ["The app is open."],
      steps: [
        {
          title: "Open the appearance gallery",
          instruction:
            "Open Settings from the sidebar, then Appearance under the App group. The page has one card, Theme, holding eight tiles.",
          detail: `The App group also holds ${offers("agents") ? "Background, Browser, Canvas, Git accounts, MCP server, Network, Updates and About" : "Getting started, Browser, Canvas, Network, Storage and About"}; Appearance is the only page that changes how the whole app looks.`,
        },
        {
          title: "Compare the eight tiles",
          instruction:
            "Read the names: Follow system, Light, Dark, OLED, Mono, Catppuccin Frappé, Catppuccin Macchiato and Catppuccin Mocha. Each tile paints a miniature of the app in the theme it offers.",
          detail:
            "The Follow system tile is split light and dark and says Now Light or Now Dark for your current OS setting. The chosen tile carries a ring in the app's accent and a check beside its name.",
        },
        {
          title: "Choose one",
          instruction:
            "Click a tile. The theme applies at once across the whole window; nothing is staged and there is no Apply button.",
          detail:
            "Arrow keys move and apply while the gallery has focus, Space selects and Tab leaves the group.",
        },
        {
          title: "Switch from the sidebar footer",
          instruction:
            "Hover the theme button in the sidebar footer and read its tooltip, which names the current theme. Open it to get the same eight options as a compact list.",
          detail:
            "Both surfaces write the same preference, so a change in one shows in the other. In the collapsed sidebar the button keeps its tooltip in the icon column.",
        },
        {
          title: "Follow the operating system",
          instruction:
            "Choose Follow system to let the OS light or dark setting decide, then flip that setting while the app is open.",
          detail:
            "Follow system is the default and follows the change live. Any named theme stays put whichever way the OS is set; only Light is a light theme, and the rest are dark-family.",
        },
        {
          title: "Read the canvas in the new theme",
          instruction:
            "Run a workflow and watch a node and the status bar. Green means passed and red means failed in every theme, a run in flight is amber, and selection is a neutral ink rather than green.",
          detail:
            "Inside the canvas the theme's accent is swapped for the neutral selection colour, so a selected node can never be mistaken for a passed one. On the rest of the window the accent is the theme's own colour.",
        },
      ],
      example: {
        caption: "The eight choices, in gallery order",
        language: "text",
        code: "Follow system        light or dark, from the OS (default)\nLight                always light\nDark                 always dark\nOLED                 true-black surfaces\nMono                 neutral, low-chroma dark\nCatppuccin Frappé    lightest Catppuccin palette\nCatppuccin Macchiato middle Catppuccin palette\nCatppuccin Mocha     darkest Catppuccin palette",
      },
      expectedResult:
        "The whole window — sidebar, canvas chrome, dialogs and the native window frame — is painted in the theme you chose, the choice survives a restart, and a passed node is green in every theme.",
      troubleshooting: [
        {
          title: "The app opens light when you chose a dark theme",
          instruction:
            "The stored preference was missing or not recognised, so the app fell back to Follow system. Choose the theme again on Settings › Appearance.",
        },
        {
          title: "The theme changes when the OS switches to dark mode",
          instruction:
            "The preference is Follow system. Pick a named theme such as Dark or Catppuccin Mocha to stop following the OS.",
        },
        {
          title: "A selected node does not look green",
          instruction:
            "That is correct. Green on the canvas belongs to passed nodes; selection, handles and the connection line use a neutral ink in every theme.",
        },
      ],
      relatedLessonIds: ["settings", "canvas"],
      destination: { label: "Open Appearance", path: "appearance" },
    },
    {
      id: "background-and-about",
      chapterId: "app",
      title: "Keep APIWeave in the tray, and find its data",
      summary:
        "Keep running in the tray, Open at login, the tray menu, and the About dialog and Settings › About page: versions, the data folder and Copy diagnostics.",
      outcome:
        "You can keep the app reachable while its window is closed, start it hidden when you sign in, and find the version and data-folder details to report a problem.",
      keywords: [
        "tray",
        "background",
        "open at login",
        "start at login",
        "autostart",
        "quit",
        "about",
        "version",
        "data folder",
        "diagnostics",
        "log",
      ],
      durationMinutes: 5,
      prerequisites: ["The desktop app is running."],
      steps: [
        {
          title: "Open the background settings",
          instruction:
            "Open Settings from the sidebar, then Background under the App group. The page has one card, When the window closes, with two switches.",
        },
        {
          title: "Keep the app running in the tray",
          instruction:
            "Turn on Keep running in the tray, then close the window.",
          detail:
            "Closing hides the window to the system tray instead of quitting, so the MCP server and git sync stay reachable and an agent can keep working. Quit from the tray menu when you are done.",
        },
        {
          title: "Use the tray menu",
          instruction:
            "Open the tray icon. The menu has Open APIWeave and Quit APIWeave.",
          detail:
            "Open APIWeave brings the hidden window back. Some Linux desktops, such as stock GNOME, show no tray icon at all; launching APIWeave again then brings the window back instead.",
        },
        {
          title: "Start hidden when you sign in",
          instruction:
            "Turn on Open at login. The next sign-in starts APIWeave hidden in the tray.",
          detail:
            "Windows and macOS record this as a system login item. Linux writes an XDG autostart entry, ~/.config/autostart/apiweave.desktop; a compositor that reads neither, such as Hyprland or Sway without uwsm, needs exec-once = apiweave --hidden in its own config.",
        },
        {
          title: "Open About",
          instruction:
            "Click the version button in the sidebar footer, or open Settings → About. Both show the same content.",
          detail:
            "The dialog is titled About APIWeave. Try it from the command palette too: press Ctrl+K and choose About APIWeave.",
        },
        {
          title: "Read the versions and the data folder",
          instruction:
            "Read the version line, then the Electron, Chromium, Node and Platform rows. Under Data folder, use Reveal to open it in your file manager or Copy to put the path on the clipboard.",
          detail:
            "The data folder holds the local database and the secrets keyfile. The Platform row names the OS, architecture and kernel release, such as Windows (x64) · 10.0.22631.",
        },
        {
          title: "Copy the diagnostics",
          instruction:
            "Click Copy diagnostics. The label flips to Copied, and the clipboard holds the version, runtime versions, platform and data folder as plain text.",
          detail:
            "The block carries nothing that could hold a credential, so it is safe to paste into a bug report. Logs are separate: Settings → Updates → Show update log opens today's log file.",
        },
      ],
      example: {
        caption: "What Copy diagnostics puts on the clipboard",
        language: "text",
        code: "APIWeave 1.4.2\nElectron <version>\nChromium <version>\nNode <version>\nPlatform Windows (x64) · <build>\nData folder C:\\Users\\you\\AppData\\Roaming\\APIWeave",
      },
      expectedResult:
        "Closing the window leaves APIWeave running in the tray, a sign-in starts it hidden when you asked for that, and you can quote the exact version, platform and data-folder path from About.",
      troubleshooting: [
        {
          title: "There is no tray icon",
          instruction:
            "Some Linux desktops show no tray at all. The window is still running: launch APIWeave again to bring it back, and quit with the app's own Quit command.",
        },
        {
          title: "Closing the window quit the app",
          instruction:
            "Keep running in the tray is off. Turn it on under Settings › Background, then close the window again.",
        },
        {
          title: "About shows an error instead of the versions",
          instruction:
            "The app could not read its own details from the main process. Reopen the dialog, and if it keeps failing restart the app and report the message it shows.",
        },
      ],
      relatedLessonIds: ["settings", "updates", "appearance"],
      destination: { label: "Open Background", path: "background" },
    },
    {
      id: "network",
      // Its steps add certificates by their files.
      needs: "certificates",
      chapterId: "app",
      title: "Network: proxy, CAs and client certificates",
      summary:
        "Settings → Network: the proxy and its bypass list, trusting the operating system's certificates, adding a private CA, presenting a client certificate for mutual TLS, where the credentials are stored, and what the settings do not cover.",
      outcome:
        "You can send a run through a corporate proxy, trust an internal certificate authority, present a client certificate to one host, and say which surfaces use each setting.",
      keywords: [
        "network",
        "proxy",
        "no_proxy",
        "bypass",
        "certificate",
        "ca",
        "client certificate",
        "mtls",
        "mutual tls",
        "pem",
        "pfx",
        "corporate",
        "tls",
      ],
      durationMinutes: 7,
      prerequisites: [
        "The desktop app is running.",
        "A proxy address, or a CA certificate file, or both.",
      ],
      steps: [
        {
          title: "Open the network settings",
          instruction:
            "Open Settings from the sidebar, then Network under the App group. The page has three cards, Proxy, Certificate authorities and Client certificates, with Save at the bottom.",
          detail:
            "The settings are machine-wide: every workspace and every run uses them.",
        },
        {
          title: "Set the proxy",
          instruction:
            "In Proxy, enter the Proxy URL, such as http://proxy.corp.example:3128. Leave it empty to connect directly, and list hosts that skip it in Bypass the proxy for, comma-separated in NO_PROXY syntax.",
          detail:
            "The default bypass is localhost,127.0.0.1,[::1], and .corp.example covers its subdomains. Put the credentials in Username and Password, never in the URL: a URL with credentials in it is refused.",
        },
        {
          title: "Trust the certificates you need",
          instruction:
            offers("file-choice")
              ? "In Certificate authorities, leave Trust the operating system's certificates on to accept a CA already installed in the system store. For a private CA, click Add CA certificate (PEM)… and choose the file."
              : "In Certificate authorities, leave Trust the operating system's certificates on to accept a CA already installed in the system store. For a private CA, enter the file's full path under CA certificate file (PEM) and click Add.",
          detail:
            "The file is read on Save and again at startup, and one file may hold several certificates. The trash button beside an entry removes it.",
        },
        {
          title: "Present a client certificate",
          instruction:
            `In Client certificates, click Add client certificate and fill in Host, such as api.example.com, *.example.com or api.example.com:8443, then ${offers("file-choice") ? "choose" : "enter the full paths under"} Certificate (PEM) and Key (PEM), or an Or PFX / PKCS#12 file instead.`,
          detail:
            "Type a Passphrase for an encrypted key or PFX. The first entry whose host matches a request is used, and the match is made again on each redirect hop. Remove deletes the entry, and its passphrase with it on Save.",
        },
        {
          title: "Save and read the check",
          instruction:
            "Click Save. The app reads every file, parses each certificate, matches each key to its certificate and tries each passphrase before storing anything; a problem is shown above Save and nothing changes.",
          detail:
            "On success the toast reads Network settings saved. The new settings apply to the next request; the proxy password and passphrases then show Saved — type to replace.",
        },
        {
          title: "Know what the settings cover",
          instruction:
            "Expect the proxy and the TLS settings on HTTP request, SSE and WebSocket nodes, OAuth 2.0 token requests and OpenAPI imports from a URL. gRPC calls and discovery use the CAs and client certificates but are not proxied, and browser steps use the proxy only.",
          detail:
            "Each node can still turn verification off for itself: SSL verify on an HTTP request node's Settings tab, or Verify TLS certificates on an SSE, WebSocket or gRPC node. There is no app-wide insecure switch.",
        },
        {
          title: "Know what is not shared",
          instruction:
            "Treat the proxy password and passphrases as write-only: they are encrypted in the app's database and never sent back to the window. None of the settings travel in a workflow, bundle or export.",
          detail:
            "Only the Settings page can change them. An agent over MCP can run a workflow but cannot set a proxy or trust another server, because the network settings have no MCP route.",
        },
      ],
      example: {
        caption: "A corporate proxy and an internal CA",
        language: "text",
        code: "Proxy\n  Proxy URL              http://proxy.corp.example:3128\n  Bypass the proxy for   localhost,127.0.0.1,.corp.example\n  Username               ada\n  Password               (typed once; then Saved — type to replace)\n\nCertificate authorities\n  Trust the operating system's certificates   on\n  Add CA certificate (PEM)…                    corp-root.pem\n\nCLI equivalent\n  NO_PROXY=\"localhost,127.0.0.1,.corp.example\" \\\n  apiweave run orders.aweproject \\\n    --proxy http://proxy.corp.example:3128 \\\n    --ca-cert corp-root.pem",
      },
      expectedResult:
        "Requests to the vendor API go through the proxy and accept its private CA, internal hosts skip the proxy, and a host that needs mutual TLS receives the client certificate you configured.",
      troubleshooting: [
        {
          title: "The proxy answers 407 Proxy Authentication Required",
          instruction:
            "Put the user name and password in Username and Password rather than in Proxy URL, then Save. A password is only sent when a user name is set.",
        },
        {
          title: "A request fails with UNABLE_TO_VERIFY_LEAF_SIGNATURE",
          instruction:
            `Add the CA that signed the server's certificate ${offers("file-choice") ? "with Add CA certificate (PEM)…" : "under CA certificate file (PEM)"}, or rely on Trust the operating system's certificates if the CA is in the system store. Adding the server's own certificate does not help.`,
        },
        {
          title: "Save refuses a certificate",
          instruction:
            "The path no longer resolves, the key does not match the certificate, or the passphrase is wrong. Choose the files again or retype the passphrase; nothing is stored until every check passes.",
        },
        {
          title: "A host goes through the proxy when it should not",
          instruction:
            "Check Bypass the proxy for. .example.com covers its subdomains, and the default list already sends localhost, 127.0.0.1 and [::1] directly.",
        },
        {
          title: "An HTTP request trusts a private CA but a browser step does not",
          instruction:
            "Browser steps take the proxy but use the browser's own certificate store, so add the CA there, or use apiweave run --insecure in CI.",
        },
      ],
      relatedLessonIds: ["settings", "http-requests", "protocols", "git-ci"],
      destination: { label: "Open Network", path: "network" },
    },
  ],
};
