# Web Interface

*Use APIWeave in your own browser, on the computer it runs on. Off by default; you turn it on in Settings › Web interface.*

## Prerequisites

- The desktop app is running. It can be hidden in the tray: see [Background settings](app-tour.md#background-settings).
- Chrome, Edge or Firefox, or Safari on macOS 26 or later.

## Table of Contents

- [Turn it on](#turn-it-on)
- [The address](#the-address)
- [What works in the browser](#what-works-in-the-browser)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Turn it on

1. In the desktop app, open **Settings › Web interface** and turn on **Enable the web interface**.
2. Click **Open in browser**. This opens your default browser and signs it in until you quit APIWeave, at most 30 days.
3. After you have quit APIWeave and started it again, click **Open in browser** again. [The address](#the-address) is new at each start.

While the interface is on, the tray menu has **Open in browser** too.

To sign in to another browser or profile on this computer, click **Copy sign-in link** and paste it into that browser’s address bar within one minute. Keep the link private. It works once and signs that profile in until you quit APIWeave, at most 30 days. **Copy address** copies only the address for browsers already signed in.

### Skip sign-in temporarily

On a trusted computer, turn off **Require sign-in** in the desktop app and confirm **Allow without sign-in**. Open the address directly in any local browser. Other local programs can also use the full app, including running commands as you. On Windows and macOS this includes other users of the computer.

Turn **Require sign-in** back on to disconnect temporary sessions. Quitting APIWeave or stopping the web interface also restores the requirement. Closing the window to the tray leaves access open. Previously signed-in profiles stay signed in until you quit APIWeave or turn off the web interface, at most 30 days.

What was changed while sign-in was off stays, such as settings, agents or a token for MCP that was read, so look through them if somebody else could have used it.

## The address

The address is new each time the web interface starts: `apiweave-`, twelve random characters, `.localhost`. APIWeave shows it under **Address**, with a port when it needs one:

| Address | When |
| --- | --- |
| `http://apiweave-<random>.localhost` | Port 80 is free. This is usual on Windows. macOS and Linux normally reserve port 80 for administrators. |
| `http://apiweave-<random>.localhost:47280` | Port 80 is taken or not allowed. |
| `http://apiweave-<random>.localhost:<port>` | Both are taken. APIWeave remembers the port and tries it again next time. |

A bookmark or a typed address therefore stops working when APIWeave restarts, or when you turn the web interface off and on. Open the page with **Open in browser**, in the tray menu or in **Settings › Web interface**. An old address that reaches APIWeave on the same port says so, and signs nothing in.

## What works in the browser

Everything the desktop window does: workflows, runs, projects, environments and secrets, version history and branches, coding agents and their terminals, recording, OAuth sign-in and every Settings page.

APIWeave keeps what the page remembers, such as the theme, the sidebar, canvas settings and tutorial progress, and all your browsers share it. The desktop window keeps its own. Copied canvas nodes stay in the tab you copied them in.

A browser cannot be asked before APIWeave ends. So while a connected tab holds unsaved changes, APIWeave asks you in the desktop app before it quits, or restarts to install an update.

The desktop window and the browser can be open together. Runs, workflow edits, git status, branch changes and agent sessions show up in both as they happen. Other changes, such as a new environment, may need a page reload in the other one.

A few things differ, because the page is in a browser:

- **File and folder pickers** open on the desktop and may appear behind the browser. So does the browser window a recording opens.
- **Some shortcuts** belong to the browser, such as `Ctrl+N`, `Ctrl+T` and `Ctrl+W`.
- **A recording** stays with the page that started it. The other one shows the steps once they are saved.
- **An agent's terminal** open in both takes the size of the one you clicked last.
- **Turning off the web interface** from the browser disconnects the page. Turn it on again in the desktop app.

## Security

- **This computer only.** APIWeave listens on `127.0.0.1` and `::1`, so other devices on your network cannot reach it.
- **Your user only, on Linux.** Other users of the computer can read the sign-in link in the process list while the browser starts, so APIWeave answers only programs that run as you (or as root). It asks the system who is at the other end of each connection.
- **No such check on macOS and Windows.** There APIWeave does not look at which user is connecting. What protects you is the sign-in: another user of the computer who gets hold of the link in its one minute, before your browser uses it, is signed in. If you share the computer with people you do not trust, leave the web interface off.
- **Sign-ins end with APIWeave,** or after 30 days. They are held in memory and never written down.
- **Close its tabs before you quit APIWeave on a shared computer.** A tab that lost APIWeave loads nothing more from that address and sends nothing by itself. **Try again** sends its sign-in only after what answers on the port has shown that it holds that sign-in. The check starts when the tab notices the loss, so what it sends in the instant before is not checked. Reloading the tab still opens whatever answers there.
- **Sign-in is required by default.** When you allow access without sign-in, temporary sessions are held in memory too.
- **The sign-in stays at this address.** The browser keeps it in the page's own storage, which other ports of the address cannot read, not in a cookie, which it would send to them. The entry stays in the browser after the sign-in has ended, until you clear the site's data, and signs in nowhere.
- **Other websites are refused.** Requests must carry the interface's own address as their host and origin.
- **Secret values are never shown**, as in the desktop app.
- **MCP access alone** gives agents no access to git accounts, terminals or settings. With sign-in off, any program that can reach the local interface can use those features directly.
- **Turning it off** closes every connection and signs out every browser.

Anyone who can use your signed-in browser profile can do everything you can in the app: run workflows that send your secrets, push to your git repositories, change settings, and start agents, which run commands on this computer. Browser extensions that can read every site can do the same.

## Troubleshooting

- **If the browser says it is not signed in**, use **Open in browser** or copy a fresh sign-in link from **Settings › Web interface**. Sign-ins end when you quit APIWeave or turn the interface off, and after 30 days.
- **If the browser says "APIWeave answers only programs of the user it runs as"**, the browser runs as another user, or this Linux system hides `/proc/net/tcp`. Start the browser as the user who runs APIWeave.
- **If the page says "Not connected to APIWeave"**, make sure the app is running and click **Try again**. If it says that APIWeave was restarted, that something else answers, or that the sign-in was not accepted, open the web interface again with **Open in browser**. In each case, **Download unsaved changes** saves each workflow you had not saved as a file that **Import** reads. The file leaves out the chosen environment and, as **Export** does, credentials typed into the workflow. A part of the page that was not opened before the connection was lost opens after a reload.
- **If another program can't use port 80, or `localhost` shows a message from APIWeave**, turn the interface off, start that program, then turn it on again. APIWeave moves to another port.
- **If the browser can't find the address**, use **Copy sign-in link** and open it in Chrome, Edge or Firefox. Safari before macOS 26, and some Linux systems, do not resolve `.localhost` names.

## Related

- [Tour of the App](app-tour.md)
- [Environments and Secrets](environments-and-secrets.md)
- [Architecture](../reference/architecture.md)
